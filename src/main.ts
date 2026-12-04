import { App, EventRef, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, Vault, normalizePath } from "obsidian";
import { SyncManager } from "./sync";
import { sanitizeData } from "./merge";
import type { StoreData } from "./store";
import { Store } from "./store";
import { ShoppingView, VIEW_TYPE } from "./view";

const TASK_RE = /^\s*[-*+] \[(.)\] (.*)$/;
const COUNT_RE = /\s*%%bought:(\d+)%%\s*$/;

export default class ShoppingListPlugin extends Plugin {
  store!: Store;
  sync!: SyncManager;

  /** Plugin folder; holds data.json (the list) and settings.json (this device's settings). */
  private dir = "";
  /** Optional vault path of a shared list file; empty means data.json in the plugin folder. */
  dataFile = "";

  private get settingsPath() {
    return `${this.dir}/settings.json`;
  }

  /** The file the list is synced through. */
  syncPath(): string {
    return normalizePath(this.dataFile.trim() || `${this.dir}/data.json`);
  }

  async saveSettings() {
    await this.app.vault.adapter.write(this.settingsPath, JSON.stringify({ dataFile: this.dataFile }, null, 2));
  }

  private async loadSettings() {
    const adapter = this.app.vault.adapter;
    if (!(await adapter.exists(this.settingsPath))) return;
    try {
      const raw = JSON.parse(await adapter.read(this.settingsPath)) as { dataFile?: unknown };
      if (typeof raw.dataFile === "string") this.dataFile = raw.dataFile;
    } catch {
      /* unreadable settings: use defaults */
    }
  }

  /** Starting list: the shared file if configured and readable, else the plugin's data.json. */
  private async loadInitial(): Promise<StoreData | null> {
    const adapter = this.app.vault.adapter;
    if (this.dataFile.trim()) {
      const path = this.syncPath();
      if (await adapter.exists(path)) {
        const shared = sanitizeData(JSON.parse(await adapter.read(path)) as unknown);
        if (shared) return shared;
      }
    }
    return sanitizeData((await this.loadData()) as unknown);
  }

  async onload() {
    // The sync manager is the only writer of the list file, so edits from other devices
    // are merged, not overwritten. data.json syncs with the vault like any other file.
    this.dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    await this.loadSettings();
    this.store = new Store(await this.loadInitial().catch(() => null), () => this.sync.schedule(200));
    this.sync = new SyncManager(this.app, this.store, () => this.syncPath());
    this.addSettingTab(new ShoppingSettingTab(this.app, this));

    // Pick up changes synced from other devices.
    const poke = (path: string) => {
      if (this.sync.isRelevant(path)) this.sync.schedule(1000);
    };
    // "raw" is Obsidian's low-level file watcher; it also fires for files the vault doesn't index.
    const vault = this.app.vault as Vault & { on(name: "raw", cb: (path: string) => void): EventRef };
    this.registerEvent(vault.on("raw", poke));
    this.registerEvent(this.app.vault.on("modify", (f) => poke(f.path)));
    this.registerEvent(this.app.vault.on("create", (f) => poke(f.path)));
    this.registerDomEvent(window, "focus", () => this.sync.schedule(200));
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState === "visible") this.sync.schedule(200);
    });
    // Safety net for platforms (mobile) where file events can be missed.
    this.registerInterval(window.setInterval(() => this.sync.schedule(0), 60_000));
    this.app.workspace.onLayoutReady(() => void this.sync.syncNow());

    this.registerView(VIEW_TYPE, (leaf) => new ShoppingView(leaf, this.store));

    this.addRibbonIcon("shopping-cart", "Open shopping list", () => this.activateView());
    this.addCommand({
      id: "open-shopping-list",
      name: "Open shopping list",
      callback: () => this.activateView(),
    });
    this.addCommand({
      id: "import-from-note",
      name: "Import items from the current note's checklist",
      callback: () => this.importFromNote(),
    });
  }

  async activateView() {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = existing ?? this.app.workspace.getLeaf("tab");
    if (!existing) await leaf.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** One-off import of an old checklist note. Unticked items go to To Buy. */
  private async importFromNote() {
    const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
    if (!file) {
      new Notice("Open the note with your checklist first.");
      return;
    }
    const text = await this.app.vault.read(file);
    const items: { name: string; count: number; toBuy: boolean }[] = [];
    for (const line of text.split("\n")) {
      const m = line.match(TASK_RE);
      if (!m) continue;
      const c = m[2].match(COUNT_RE);
      items.push({
        name: m[2].replace(COUNT_RE, ""),
        count: c ? parseInt(c[1], 10) : 0,
        toBuy: m[1] === " ",
      });
    }
    const n = this.store.importItems(items);
    new Notice(`Imported ${n} item${n === 1 ? "" : "s"}.`);
  }
}

class ShoppingSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: ShoppingListPlugin,
  ) {
    super(app, plugin);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Shared list file")
      .setDesc(
        "Optional. A path inside your vault, e.g. Family/shopping-list.json, in a folder you share. Everyone who uses the same file shares the list. Leave empty to sync through this plugin's own data.json.",
      )
      .addText((t) =>
        t
          .setPlaceholder("Family/shopping-list.json")
          .setValue(this.plugin.dataFile)
          .onChange(async (v) => {
            this.plugin.dataFile = v.trim();
            await this.plugin.saveSettings();
            this.plugin.sync.schedule(1500);
          }),
      );
    new Setting(containerEl).setName("Sync now").addButton((b) =>
      b.setButtonText("Sync").onClick(async () => {
        await this.plugin.sync.syncNow();
        new Notice("Shopping list synced.");
      }),
    );
  }
}

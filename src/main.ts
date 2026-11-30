import { MarkdownView, Notice, Plugin } from "obsidian";
import { Store } from "./store";
import { ShoppingView, VIEW_TYPE } from "./view";

const TASK_RE = /^\s*[-*+] \[(.)\] (.*)$/;
const COUNT_RE = /\s*%%bought:(\d+)%%\s*$/;

export default class ShoppingListPlugin extends Plugin {
  store!: Store;

  async onload() {
    this.store = new Store(await this.loadData(), () => void this.saveData(this.store.data));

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
    this.app.workspace.revealLeaf(leaf);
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

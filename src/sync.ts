import { App, Notice, normalizePath } from "obsidian";
import { parseData, serializeData } from "./merge";
import type { Store } from "./store";

/** Keeps the store in step with a JSON file in the vault that another device may also be writing. */
export class SyncManager {
  private queue: Promise<void> = Promise.resolve();
  private timer: number | null = null;
  private warnedBroken = false;

  private store!: Store;

  constructor(
    private app: App,
    private getPath: () => string,
  ) {}

  attach(store: Store) {
    this.store = store;
  }

  /** Stops pending syncs; waits for a running one so a last edit isn't lost. */
  dispose(): Promise<void> {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
      return this.syncNow();
    }
    return this.queue;
  }

  path(): string {
    return normalizePath(this.getPath());
  }

  /** True if `path` is the data file or something that looks like a conflicted copy or backup of it. */
  isRelevant(path: string): boolean {
    const main = this.path();
    if (!main) return false;
    return path === main || this.isConflictCopy(path, main);
  }

  private isConflictCopy(path: string, main: string): boolean {
    const [dir, name] = split(path);
    const [mainDir, mainName] = split(main);
    const stem = mainName.replace(/\.[^.]*$/, "");
    if (dir !== mainDir || name === mainName || !name.startsWith(stem)) return false;
    // rclone: "x.json.conflict1"; Nextcloud: "x (conflicted copy …).json"; Foldersync: "x.json.<time>.foldersync.old"
    return /conflict/i.test(name) || /\.foldersync\.old$/i.test(name);
  }

  /** Sync soon; bursts of changes collapse into one. */
  schedule(delay = 500) {
    if (!this.path()) return;
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.syncNow();
    }, delay);
  }

  syncNow(): Promise<void> {
    this.queue = this.queue.then(() => this.run()).catch((e) => console.error("Shopping list sync failed", e));
    return this.queue;
  }

  private async run() {
    const path = this.path();
    if (!path) return;
    const adapter = this.app.vault.adapter;

    const text = (await adapter.exists(path)) ? await adapter.read(path) : null;
    if (text !== null) {
      const remote = parseData(text);
      if (!remote) {
        // Possibly caught mid-sync. Never overwrite what we can't read.
        if (!this.warnedBroken) new Notice(`Shopping list: can't read ${path}; will retry.`);
        this.warnedBroken = true;
        return;
      }
      this.warnedBroken = false;
      this.store.mergeRemote(remote);
    }

    // Copies left behind by Nextcloud / rclone / Foldersync when both sides changed at once.
    const [dir] = split(path);
    const conflicts: string[] = [];
    if (await adapter.exists(dir || "/")) {
      for (const f of (await adapter.list(dir || "/")).files) {
        if (!this.isConflictCopy(f, path)) continue;
        const data = parseData(await adapter.read(f));
        if (!data) continue;
        this.store.mergeRemote(data);
        conflicts.push(f);
      }
    }

    const out = serializeData(this.store.data);
    if (out !== text) {
      if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
      await adapter.write(path, out);
    }
    // Only after the merged result is safely written.
    for (const f of conflicts) await adapter.remove(f);
  }
}

function split(path: string): [string, string] {
  const i = path.lastIndexOf("/");
  return i < 0 ? ["", path] : [path.slice(0, i), path.slice(i + 1)];
}

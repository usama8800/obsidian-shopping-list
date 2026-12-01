export interface Item {
  id: string;
  name: string;
  /** How many grocery runs this item has been bought in. */
  count: number;
  /** On today's shopping list. */
  toBuy: boolean;
  /** Picked up (ticked off) during the current run. */
  got: boolean;
  /** Permanent note shown in All Items (e.g. preferred brand). */
  note?: string;
  /** Note for the current run only (e.g. quantity); cleared once bought or removed from To Buy. */
  runNote?: string;
  /** Single-time buy: deleted once bought instead of being kept for next time. */
  once?: boolean;
  /** Position in the To Buy list (lower is higher up). */
  order?: number;
}

/** Lowercased words of a name, ignoring punctuation and order ("Pen - Black" ~ "black pen"). */
export function tokens(name: string): string[] {
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** True if every word typed in `query` appears (as a prefix/substring) in some word of `name`. */
export function matchesQuery(name: string, query: string): boolean {
  const q = tokens(query);
  const words = tokens(name);
  return q.every((t) => words.some((w) => w.includes(t)));
}

export interface UndoStep {
  label: string;
  run: () => boolean;
}

export interface StoreData {
  items: Item[];
}

type Listener = () => void;

export class Store {
  data: StoreData;
  private listeners = new Set<Listener>();

  constructor(saved: Partial<StoreData> | null, private persist: () => void) {
    this.data = { items: saved?.items ?? [] };
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    this.persist();
    this.listeners.forEach((fn) => fn());
  }

  private find(name: string): Item | undefined {
    const key = tokens(name).sort().join(" ");
    if (!key) return undefined;
    return this.data.items.find((i) => tokens(i.name).sort().join(" ") === key);
  }

  /** Items sorted most-bought first, then alphabetically. */
  sorted(filter?: (i: Item) => boolean): Item[] {
    return this.data.items
      .filter(filter ?? (() => true))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  /** To Buy items in the user's order; once items always come after normal ones. */
  toBuyList(): Item[] {
    return this.data.items
      .filter((i) => i.toBuy)
      .sort(
        (a, b) =>
          Number(!!a.once) - Number(!!b.once) ||
          (a.order ?? -1) - (b.order ?? -1) ||
          b.count - a.count ||
          a.name.localeCompare(b.name),
      );
  }

  /** Normal items go to the bottom; once items go to the top of the once group (just below the normal items). */
  private nextOrder(once?: boolean): number {
    const buying = this.data.items.filter((i) => i.toBuy);
    if (once) return Math.min(0, ...buying.filter((i) => i.once).map((i) => i.order ?? -1)) - 1;
    return Math.max(0, ...buying.map((i) => i.order ?? 0)) + 1;
  }

  /** Moves a To Buy item to just before (or after) another To Buy item. */
  moveInToBuy(item: Item, target: Item, after: boolean): void {
    if (item === target) return;
    const list = this.toBuyList().filter((i) => i !== item);
    const at = list.indexOf(target) + (after ? 1 : 0);
    list.splice(at, 0, item);
    list.forEach((it, idx) => (it.order = idx + 1));
    this.changed();
  }

  /** Adds an item (or puts an existing one on the To Buy list). */
  add(name: string, toBuy: boolean, once = false): void {
    name = name.trim();
    if (!name) return;
    const existing = this.find(name);
    if (existing) {
      if (toBuy && !existing.toBuy) this.markToBuy(existing);
    } else {
      const item: Item = {
        id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        name,
        count: 0,
        toBuy,
        got: false,
      };
      if (once) item.once = true;
      if (toBuy) item.order = this.nextOrder(item.once);
      this.data.items.push(item);
      this.pushUndo(`Added "${name}"`, () => this.dropItem(item));
    }
    this.changed();
  }

  /** Puts an item on To Buy, recording an undo step. */
  private markToBuy(item: Item): void {
    item.order = this.nextOrder(item.once);
    item.toBuy = true;
    item.got = false;
    this.pushUndo(`Added "${item.name}" to To Buy`, () => {
      if (!this.data.items.includes(item)) return false;
      item.toBuy = false;
      item.got = false;
      delete item.runNote;
      return true;
    });
  }

  setOnce(item: Item, once: boolean): void {
    if (once) item.once = true;
    else delete item.once;
    this.changed();
  }

  setToBuy(item: Item, toBuy: boolean): void {
    // A single-time item has no reason to stay once it's off the list.
    if (!toBuy && item.once) {
      this.remove(item);
      return;
    }
    if (toBuy && !item.toBuy) this.markToBuy(item);
    else {
      if (!toBuy && item.toBuy) {
        const { got, runNote } = item;
        this.pushUndo(`Removed "${item.name}" from To Buy`, () => {
          if (!this.data.items.includes(item)) return false;
          item.toBuy = true;
          item.got = got;
          if (runNote) item.runNote = runNote;
          return true;
        });
      }
      item.toBuy = toBuy;
      item.got = false;
      if (!toBuy) delete item.runNote;
    }
    this.changed();
  }

  setNote(item: Item, note: string): void {
    note = note.trim();
    if (note) item.note = note;
    else delete item.note;
    this.changed();
  }

  setRunNote(item: Item, note: string): void {
    note = note.trim();
    if (note) item.runNote = note;
    else delete item.runNote;
    this.changed();
  }

  setGot(item: Item, got: boolean): void {
    item.got = got;
    this.changed();
  }

  /** Renames an item. Returns false if the name is empty or taken by another item. */
  rename(item: Item, name: string): boolean {
    name = name.trim();
    if (!name) return false;
    const other = this.find(name);
    if (other && other !== item) return false;
    item.name = name;
    this.changed();
    return true;
  }

  setCount(item: Item, count: number): void {
    item.count = Math.max(0, Math.floor(count));
    this.changed();
  }

  /** Undo steps for adds, add-to-To-Buy and deletes (most recent last). In memory only. */
  private undoStack: UndoStep[] = [];

  private pushUndo(label: string, run: () => boolean): UndoStep {
    const step = { label, run };
    this.undoStack.push(step);
    return step;
  }

  private dropItem(item: Item): boolean {
    if (!this.data.items.includes(item)) return false;
    this.data.items = this.data.items.filter((i) => i !== item);
    return true;
  }

  remove(item: Item): void {
    const index = this.data.items.indexOf(item);
    if (index < 0) return;
    this.dropItem(item);
    this.pushUndo(`Deleted "${item.name}"`, () => {
      if (this.find(item.name)) return false; // name taken since
      this.data.items.splice(Math.min(index, this.data.items.length), 0, item);
      return true;
    });
    this.changed();
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Label of the step `undo()` would revert next. */
  undoLabel(): string | undefined {
    return this.undoStack[this.undoStack.length - 1]?.label;
  }

  /** Reverts the latest step. Returns its label and whether it could be applied. */
  undo(): { label: string; ok: boolean } | undefined {
    const s = this.undoStack.pop();
    if (!s) return undefined;
    const ok = s.run();
    this.changed();
    return { label: s.label, ok };
  }

  /** Items picked up count as bought; anything not picked up stays on the list. */
  finishRun(): number {
    let n = 0;
    const bought = new Set<Item>();
    for (const item of this.data.items) {
      if (item.toBuy && item.got) {
        if (item.once) bought.add(item);
        item.count += 1;
        item.toBuy = false;
        item.got = false;
        delete item.runNote;
        n++;
      }
    }
    if (bought.size) this.data.items = this.data.items.filter((i) => !bought.has(i));
    this.changed();
    return n;
  }

  /** Imports items, skipping names that already exist. Returns how many were added. */
  importItems(items: { name: string; count: number; toBuy: boolean }[]): number {
    let n = 0;
    for (const { name, count, toBuy } of items) {
      if (!name.trim() || this.find(name)) continue;
      this.data.items.push({
        id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim(),
        count,
        toBuy,
        got: false,
      });
      n++;
    }
    this.changed();
    return n;
  }
}

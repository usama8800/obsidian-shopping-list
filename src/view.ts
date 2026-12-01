import { ItemView, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import { Item, Store, matchesQuery } from "./store";

export const VIEW_TYPE = "shopping-list-view";

export class ShoppingView extends ItemView {
  private toBuyEl!: HTMLElement;
  private finishBtn!: HTMLButtonElement;
  private onceHeadEl!: HTMLElement;
  private onceEl!: HTMLElement;
  private allEl!: HTMLElement;
  private undoBtn!: HTMLButtonElement;
  private addText = "";

  constructor(leaf: WorkspaceLeaf, private store: Store) {
    super(leaf);
  }

  getViewType() {
    return VIEW_TYPE;
  }
  getDisplayText() {
    return "Shopping list";
  }
  getIcon() {
    return "shopping-cart";
  }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("shopping-list-view");

    // ---- To Buy ----
    const buyHeader = root.createDiv({ cls: "sl-header" });
    buyHeader.createEl("h3", { text: "To Buy" });
    const actions = buyHeader.createDiv({ cls: "sl-actions" });
    const undo = this.undoBtn = actions.createEl("button", { text: "Undo" });
    undo.onclick = () => this.undo();
    const finish = this.finishBtn = actions.createEl("button", { text: "Finish run", cls: "mod-cta" });
    finish.title = "Count ticked items as bought and remove them from the list";
    finish.onclick = () => {
      const n = this.store.finishRun();
      new Notice(n ? `Recorded ${n} item${n === 1 ? "" : "s"}.` : "Tick the items you picked up first.");
    };
    this.toBuyEl = root.createDiv({ cls: "sl-list" });

    // ---- One-time ----
    this.onceHeadEl = root.createEl("h3", { text: "One-time" });
    this.onceEl = root.createDiv({ cls: "sl-list" });

    // ---- All Items ----
    root.createEl("h3", { text: "All Items" });
    const controls = root.createDiv({ cls: "sl-controls" });

    const add = controls.createEl("input", { type: "text", placeholder: "Add new item…" });
    // Typing a new item filters All Items so near-duplicates ("Black Pen" vs "Pen - Black") are visible.
    add.oninput = () => {
      this.addText = add.value;
      this.renderAll();
    };
    const onceLabel = controls.createEl("label", { cls: "sl-once-toggle", title: "Single-time buy: removed after you buy it" });
    const onceBox = onceLabel.createEl("input", { type: "checkbox" });
    onceLabel.createSpan({ text: "Once" });
    add.onkeydown = (e) => {
      if (e.key === "Enter" && add.value.trim()) {
        this.store.add(add.value, true, onceBox.checked);
        add.value = "";
        this.addText = "";
        this.renderAll();
      }
    };

    root.createDiv({ cls: "sl-hint", text: "New items are added to To Buy. Items are sorted by how often you buy them." });
    this.allEl = root.createDiv({ cls: "sl-list" });

    this.register(this.store.subscribe(() => this.refresh()));
    this.refresh();
  }

  private refresh() {
    this.undoBtn.toggle(this.store.canUndo());
    this.undoBtn.title = `Undo: ${this.store.undoLabel() ?? ""}`;
    this.renderToBuy();
    this.renderAll();
  }

  private renderToBuy() {
    const all = this.store.toBuyList();
    this.finishBtn.toggle(all.length > 0);
    const regular = all.filter((i) => !i.once);
    const once = all.filter((i) => i.once);
    this.toBuyEl.empty();
    if (!regular.length) {
      this.toBuyEl.createDiv({ cls: "sl-empty", text: "Nothing to buy. Add something from All Items below." });
    } else this.renderRows(this.toBuyEl, regular);
    this.onceHeadEl.toggle(once.length > 0);
    this.onceEl.toggle(once.length > 0);
    this.onceEl.empty();
    this.renderRows(this.onceEl, once);
  }

  private renderRows(el: HTMLElement, items: Item[]) {
    const rowItems = new Map<HTMLElement, Item>();
    for (const item of items) {
      const row = el.createDiv({ cls: "sl-row" + (item.got ? " sl-got" : "") });
      const handle = row.createSpan({ cls: "sl-handle", attr: { "aria-label": "Drag to reorder" } });
      setIcon(handle, "grip-horizontal");
      rowItems.set(row, item);
      this.attachDrag(handle, row, el, rowItems);
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = item.got;
      cb.onchange = () => this.store.setGot(item, cb.checked);
      const name = row.createSpan({ cls: "sl-name sl-editable", text: item.name });
      name.title = "Click to rename";
      name.onclick = () => this.editName(name, item);
      if (item.once) {
        // One-time items have no "next run", so their note is the normal item note.
        this.noteSpan(row, item.note, "Add note (e.g. brand)", (v) => this.store.setNote(item, v));
      } else {
        if (item.note) this.noteSpan(row, item.note, "Item note (e.g. brand)", (v) => this.store.setNote(item, v));
        this.noteSpan(row, item.runNote, "Add run note (e.g. quantity)", (v) => this.store.setRunNote(item, v));
      }
      this.iconButton(row, "x", "Remove from To Buy", () => (item.once ? this.store.remove(item) : this.store.setToBuy(item, false)));
    }
  }

  private renderAll() {
    const el = this.allEl;
    el.empty();
    const items = this.store.sorted((i) => !i.once && matchesQuery(i.name, this.addText));
    if (!items.length) {
      el.createDiv({ cls: "sl-empty", text: this.addText.trim() ? "No matches." : "No items yet." });
      return;
    }
    for (const item of items) {
      const row = el.createDiv({ cls: "sl-row" });
      const name = row.createSpan({ cls: "sl-name sl-editable", text: item.name });
      name.title = "Click to rename";
      name.onclick = () => this.editName(name, item);
      this.noteSpan(row, item.note, "Add note (e.g. brand)", (v) => this.store.setNote(item, v));

      const count = row.createSpan({ cls: "sl-count", text: `×${item.count}` });
      count.title = "Times bought (click to edit)";
      count.onclick = () => this.editCount(count, item);

      const slot = row.createDiv({ cls: "sl-buy-slot" });
      if (item.toBuy) {
        const btn = slot.createEl("button", { text: "✓ To Buy", cls: "sl-added" });
        btn.title = "Remove from To Buy";
        btn.onclick = () => this.store.setToBuy(item, false);
      } else {
        const btn = slot.createEl("button", { text: "+ To Buy" });
        btn.onclick = () => this.store.setToBuy(item, true);
      }
      this.iconButton(row, "trash", "Delete item", () => this.store.remove(item));
    }
  }

  private isLowerHalf(clientY: number, row: HTMLElement): boolean {
    const r = row.getBoundingClientRect();
    return clientY > r.top + r.height / 2;
  }

  // Pointer-event drag (works for mouse and touch; HTML5 DnD doesn't on mobile).
  private attachDrag(handle: HTMLElement, row: HTMLElement, list: HTMLElement, rowItems: Map<HTMLElement, Item>) {
    let pointerId: number | null = null;
    let target: HTMLElement | null = null;
    let after = false;
    const clear = () =>
      list.findAll(".sl-drop-before, .sl-drop-after").forEach((r) => r.removeClasses(["sl-drop-before", "sl-drop-after"]));
    const end = (commit: boolean) => {
      if (pointerId === null) return;
      const dragged = rowItems.get(row);
      const to = target && rowItems.get(target);
      handle.releasePointerCapture?.(pointerId);
      pointerId = null;
      row.removeClass("sl-dragging");
      clear();
      if (commit && dragged && to && to !== dragged) this.store.moveInToBuy(dragged, to, after);
      target = null;
    };
    handle.onpointerdown = (e) => {
      if (pointerId !== null || (e.pointerType === "mouse" && e.button !== 0)) return;
      e.preventDefault();
      pointerId = e.pointerId;
      handle.setPointerCapture(e.pointerId);
      row.addClass("sl-dragging");
    };
    handle.onpointermove = (e) => {
      if (e.pointerId !== pointerId) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".sl-row");
      clear();
      target = hit && hit !== row && rowItems.has(hit) ? hit : null;
      if (!target) return;
      after = this.isLowerHalf(e.clientY, target);
      target.toggleClass("sl-drop-after", after);
      target.toggleClass("sl-drop-before", !after);
    };
    handle.onpointerup = (e) => e.pointerId === pointerId && end(true);
    handle.onpointercancel = (e) => e.pointerId === pointerId && end(false);
  }

  private undo() {
    const r = this.store.undo();
    if (r) new Notice(r.ok ? `Undo successful: ${r.label}` : `Undo failed: ${r.label}`);
  }

  /** Click-to-edit note. Empty notes show a faint placeholder. */
  private noteSpan(row: HTMLElement, value: string | undefined, placeholder: string, save: (v: string) => void) {
    const span = row.createSpan({ cls: "sl-note" + (value ? "" : " sl-note-empty"), text: value || "+ note" });
    span.title = placeholder;
    span.onclick = () => {
      const input = createEl("input", { type: "text", cls: "sl-note-input", attr: { placeholder } });
      input.value = value ?? "";
      span.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = (ok: boolean) => {
        if (done) return;
        done = true;
        if (ok && input.value.trim() !== (value ?? "")) save(input.value);
        else this.refresh();
      };
      input.onblur = () => commit(true);
      input.onkeydown = (e) => {
        if (e.key === "Enter") commit(true);
        if (e.key === "Escape") commit(false);
      };
    };
  }

  private editName(el: HTMLElement, item: Item) {
    const input = createEl("input", { type: "text", cls: "sl-name-input" });
    input.value = item.name;
    el.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      if (save && input.value.trim() !== item.name) {
        if (!this.store.rename(item, input.value)) {
          new Notice("Name is empty or already used by another item.");
          this.refresh();
        }
      } else this.refresh();
    };
    input.onblur = () => commit(true);
    input.onkeydown = (e) => {
      if (e.key === "Enter") commit(true);
      if (e.key === "Escape") commit(false);
    };
  }

  private editCount(el: HTMLElement, item: Item) {
    const input = createEl("input", { type: "number", cls: "sl-count-input" });
    input.value = String(item.count);
    el.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      const n = parseInt(input.value, 10);
      if (save && !isNaN(n)) this.store.setCount(item, n);
      else this.renderAll();
    };
    input.onblur = () => commit(true);
    input.onkeydown = (e) => {
      if (e.key === "Enter") commit(true);
      if (e.key === "Escape") commit(false);
    };
  }

  private iconButton(parent: HTMLElement, icon: string, label: string, onClick: () => void) {
    const b = parent.createEl("button", { cls: "clickable-icon sl-icon", attr: { "aria-label": label } });
    setIcon(b, icon);
    b.onclick = onClick;
  }
}

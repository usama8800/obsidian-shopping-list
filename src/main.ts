import { MarkdownView, Notice, Plugin, TFolder, normalizePath } from "obsidian";
import { serializeData } from "./merge";
import { Store } from "./store";
import { FILE_EXT, ShoppingView, VIEW_TYPE } from "./view";

const TASK_RE = /^\s*[-*+] \[(.)\] (.*)$/;
const COUNT_RE = /\s*%%bought:(\d+)%%\s*$/;

export default class ShoppingListPlugin extends Plugin {
  async onload() {
    this.registerView(VIEW_TYPE, (leaf) => new ShoppingView(leaf));
    // Makes *.shopping files show up in the file explorer and open in the shopping view.
    this.registerExtensions([FILE_EXT], VIEW_TYPE);

    this.addRibbonIcon("file-plus", "New shopping list", () => void this.createList());
    this.addCommand({
      id: "new-shopping-list",
      name: "New shopping list",
      callback: () => void this.createList(),
    });
    this.addCommand({
      id: "import-from-note",
      name: "New shopping list from the current note's checklist",
      callback: () => void this.createFromNote(),
    });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((i) =>
          i.setTitle("New shopping list").setIcon("shopping-cart").onClick(() => void this.createList(file)),
        );
      }),
    );
  }

  /** Creates an untitled list next to the current note (like a new note) and opens it. */
  private async createList(folder?: TFolder, content = serializeData({ items: [], deleted: [] })) {
    const parent = folder ?? this.app.fileManager.getNewFileParent(this.app.workspace.getActiveFile()?.path ?? "");
    const dir = parent.path === "/" ? "" : parent.path;
    let path: string;
    for (let n = 0; ; n++) {
      path = normalizePath(`${dir}/Untitled${n ? " " + n : ""}.${FILE_EXT}`);
      if (!this.app.vault.getAbstractFileByPath(path)) break;
    }
    const file = await this.app.vault.create(path, content);
    await this.app.workspace.getLeaf("tab").openFile(file);
  }

  /** One-off import of an old checklist note into a new list. Unticked items go to To Buy. */
  private async createFromNote() {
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
    const store = new Store(null, () => {});
    const n = store.importItems(items);
    await this.createList(undefined, serializeData(store.data));
    new Notice(`Imported ${n} item${n === 1 ? "" : "s"}.`);
  }
}

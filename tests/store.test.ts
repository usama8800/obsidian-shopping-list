import { describe, it, expect, vi } from "vitest";
import { Store, matchesQuery } from "../src/store";

function make(items: { name: string; count?: number; toBuy?: boolean; got?: boolean; once?: boolean }[] = []) {
  const persist = vi.fn();
  const store = new Store(
    {
      items: items.map((i, n) => ({
        id: String(n),
        name: i.name,
        count: i.count ?? 0,
        toBuy: i.toBuy ?? false,
        got: i.got ?? false,
        ...(i.once ? { once: true } : {}),
      })),
    },
    persist,
  );
  return { store, persist };
}

describe("constructor", () => {
  it("handles null / empty saved data", () => {
    expect(new Store(null, () => {}).data.items).toEqual([]);
    expect(new Store({}, () => {}).data.items).toEqual([]);
  });
});

describe("add", () => {
  it("adds a trimmed new item with defaults", () => {
    const { store } = make();
    store.add("  Milk ", true);
    expect(store.data.items).toHaveLength(1);
    expect(store.data.items[0]).toMatchObject({ name: "Milk", count: 0, toBuy: true, got: false });
    expect(store.data.items[0].id).toBeTruthy();
  });

  it("ignores blank names without persisting", () => {
    const { store, persist } = make();
    store.add("   ", true);
    expect(store.data.items).toHaveLength(0);
    expect(persist).not.toHaveBeenCalled();
  });

  it("matches existing names case-insensitively and puts them on the list", () => {
    const { store } = make([{ name: "Milk" }]);
    store.add("  milk", true);
    expect(store.data.items).toHaveLength(1);
    expect(store.data.items[0].toBuy).toBe(true);
  });

  it("adding an existing item with toBuy=false does not remove it from list", () => {
    const { store } = make([{ name: "Milk", toBuy: true }]);
    store.add("Milk", false);
    expect(store.data.items[0].toBuy).toBe(true);
  });

  it("generates unique ids", () => {
    const { store } = make();
    store.add("a", false);
    store.add("b", false);
    expect(store.data.items[0].id).not.toBe(store.data.items[1].id);
  });
});

describe("sorted", () => {
  it("orders by count desc then name asc", () => {
    const { store } = make([
      { name: "Bread", count: 1 },
      { name: "Apples", count: 1 },
      { name: "Milk", count: 5 },
      { name: "Eggs", count: 0 },
    ]);
    expect(store.sorted().map((i) => i.name)).toEqual(["Milk", "Apples", "Bread", "Eggs"]);
  });

  it("applies the filter", () => {
    const { store } = make([{ name: "A", toBuy: true }, { name: "B" }]);
    expect(store.sorted((i) => i.toBuy).map((i) => i.name)).toEqual(["A"]);
  });

  it("does not reorder the underlying data", () => {
    const { store } = make([{ name: "B" }, { name: "A", count: 3 }]);
    store.sorted();
    expect(store.data.items.map((i) => i.name)).toEqual(["B", "A"]);
  });
});

describe("setters", () => {
  it("setToBuy resets got", () => {
    const { store } = make([{ name: "A", toBuy: true, got: true }]);
    store.setToBuy(store.data.items[0], false);
    expect(store.data.items[0]).toMatchObject({ toBuy: false, got: false });
  });

  it("setGot toggles got", () => {
    const { store } = make([{ name: "A", toBuy: true }]);
    store.setGot(store.data.items[0], true);
    expect(store.data.items[0].got).toBe(true);
  });

  it("setCount floors and clamps at zero", () => {
    const { store } = make([{ name: "A", count: 2 }]);
    store.setCount(store.data.items[0], 4.9);
    expect(store.data.items[0].count).toBe(4);
    store.setCount(store.data.items[0], -3);
    expect(store.data.items[0].count).toBe(0);
  });

  it("remove deletes only that item", () => {
    const { store } = make([{ name: "A" }, { name: "B" }]);
    store.remove(store.data.items[0]);
    expect(store.data.items.map((i) => i.name)).toEqual(["B"]);
  });

  it("removing a once item from To Buy deletes it", () => {
    const { store } = make([{ name: "A", toBuy: true, once: true }, { name: "B", toBuy: true }]);
    store.setToBuy(store.data.items[0], false);
    store.setToBuy(store.data.items[0], false);
    expect(store.data.items.map((i) => i.name)).toEqual(["B"]);
    expect(store.data.items[0].toBuy).toBe(false);
  });

  it("undoRemove restores the deleted item at its position", () => {
    const { store } = make([{ name: "A" }, { name: "B" }, { name: "C" }]);
    store.remove(store.data.items[1]);
    expect(store.undo()?.ok).toBe(true);
    expect(store.data.items.map((i) => i.name)).toEqual(["A", "B", "C"]);
    expect(store.undo()).toBeUndefined();
  });

  it("undoes removing an item from To Buy, restoring its run note and tick", () => {
    const { store } = make([{ name: "A", toBuy: true, got: true }]);
    store.setRunNote(store.data.items[0], "2");
    store.setToBuy(store.data.items[0], false);
    expect(store.data.items[0].runNote).toBeUndefined();
    store.undo();
    expect(store.data.items[0]).toMatchObject({ toBuy: true, got: true, runNote: "2" });
  });

  it("undoes adding a new item and adding to To Buy", () => {
    const { store } = make([{ name: "A" }]);
    store.add("New", true);
    store.setToBuy(store.data.items[0], true);
    expect(store.undo()?.label).toBe('Added "A" to To Buy');
    expect(store.data.items[0].toBuy).toBe(false);
    store.undo();
    expect(store.data.items.map((i) => i.name)).toEqual(["A"]);
    expect(store.canUndo()).toBe(false);
  });
});

describe("finishRun", () => {
  it("counts picked-up items and leaves the rest on the list", () => {
    const { store } = make([
      { name: "Got", toBuy: true, got: true, count: 2 },
      { name: "Missed", toBuy: true, got: false, count: 1 },
      { name: "NotOnList", toBuy: false, got: false, count: 7 },
    ]);
    const n = store.finishRun();
    const by = Object.fromEntries(store.data.items.map((i) => [i.name, i]));
    expect(n).toBe(1);
    expect(by.Got).toMatchObject({ count: 3, toBuy: false, got: false });
    expect(by.Missed).toMatchObject({ count: 1, toBuy: true, got: false });
    expect(by.NotOnList.count).toBe(7);
  });

  it("returns 0 when nothing was picked up", () => {
    const { store } = make([{ name: "A", toBuy: true }]);
    expect(store.finishRun()).toBe(0);
  });
});

describe("importItems", () => {
  it("adds new items, skipping blanks and existing names (case-insensitive)", () => {
    const { store } = make([{ name: "Milk" }]);
    const n = store.importItems([
      { name: "milk", count: 9, toBuy: true },
      { name: " ", count: 1, toBuy: false },
      { name: " Eggs ", count: 3, toBuy: true },
    ]);
    expect(n).toBe(1);
    expect(store.data.items).toHaveLength(2);
    expect(store.data.items[0].count).toBe(0);
    expect(store.data.items[1]).toMatchObject({ name: "Eggs", count: 3, toBuy: true, got: false });
  });

  it("skips duplicates within the same import", () => {
    const { store } = make();
    expect(
      store.importItems([
        { name: "A", count: 1, toBuy: false },
        { name: "a", count: 2, toBuy: false },
      ]),
    ).toBe(1);
  });
});

describe("persistence and subscriptions", () => {
  it("persists and notifies on each mutation", () => {
    const { store, persist } = make([{ name: "A" }]);
    const fn = vi.fn();
    store.subscribe(fn);
    store.setGot(store.data.items[0], true);
    store.add("B", false);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("unsubscribe stops notifications", () => {
    const { store } = make([{ name: "A" }]);
    const fn = vi.fn();
    const off = store.subscribe(fn);
    off();
    store.setGot(store.data.items[0], true);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("rename", () => {
  it("renames, trims, persists and notifies", () => {
    const { store, persist } = make([{ name: "Milk" }]);
    const listener = vi.fn();
    store.subscribe(listener);
    const item = store.data.items[0];

    expect(store.rename(item, "  Oat milk  ")).toBe(true);
    expect(item.name).toBe("Oat milk");
    expect(persist).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("rejects empty names without saving", () => {
    const { store, persist } = make([{ name: "Milk" }]);
    expect(store.rename(store.data.items[0], "   ")).toBe(false);
    expect(store.data.items[0].name).toBe("Milk");
    expect(persist).not.toHaveBeenCalled();
  });

  it("rejects a name used by another item, case-insensitively", () => {
    const { store, persist } = make([{ name: "Milk" }, { name: "Eggs" }]);
    const eggs = store.data.items[1];
    expect(store.rename(eggs, "milk")).toBe(false);
    expect(eggs.name).toBe("Eggs");
    expect(persist).not.toHaveBeenCalled();
  });

  it("allows changing only the case of its own name", () => {
    const { store } = make([{ name: "milk" }]);
    expect(store.rename(store.data.items[0], "Milk")).toBe(true);
    expect(store.data.items[0].name).toBe("Milk");
  });

  it("keeps id, count and toBuy, and affects sort order", () => {
    const { store } = make([{ name: "Apples", count: 2, toBuy: true }, { name: "Bread", count: 2 }]);
    const apples = store.data.items[0];
    store.rename(apples, "Zucchini");
    expect(apples).toMatchObject({ id: "0", count: 2, toBuy: true });
    expect(store.sorted().map((i) => i.name)).toEqual(["Bread", "Zucchini"]);
  });
});

describe("matchesQuery", () => {
  it("matches regardless of word order, case and punctuation", () => {
    expect(matchesQuery("Pen - Black", "black pen")).toBe(true);
    expect(matchesQuery("Pen - Black", "PEN,black")).toBe(true);
  });
  it("matches partial words while typing", () => {
    expect(matchesQuery("Pen - Black", "bla")).toBe(true);
    expect(matchesQuery("Pen - Black", "bla pe")).toBe(true);
  });
  it("rejects when any typed word is missing", () => {
    expect(matchesQuery("Pen - Black", "blue pen")).toBe(false);
    expect(matchesQuery("Pen - Black", "black pencil")).toBe(false);
  });
  it("matches everything for an empty query", () => {
    expect(matchesQuery("Milk", "")).toBe(true);
    expect(matchesQuery("Milk", "  - ")).toBe(true);
  });
});

describe("filtering the all-items list while typing a new item", () => {
  const { store } = make([
    { name: "Pen - Black", count: 3 },
    { name: "Black Beans", count: 1 },
    { name: "Milk", count: 9 },
  ]);
  const filtered = (q: string) => store.sorted((i) => matchesQuery(i.name, q)).map((i) => i.name);

  it("shows the similar item when typed in a different order", () => {
    expect(filtered("Black Pen")).toEqual(["Pen - Black"]);
  });
  it("shows all items matching a shared word, most-bought first", () => {
    expect(filtered("black")).toEqual(["Pen - Black", "Black Beans"]);
  });
  it("shows nothing for an unrelated item and everything when cleared", () => {
    expect(filtered("Bread")).toEqual([]);
    expect(filtered("")).toHaveLength(3);
  });
});

describe("duplicate detection", () => {
  it("add() reuses an item whose words match in a different order", () => {
    const { store } = make([{ name: "Pen - Black" }]);
    store.add("Black Pen", true);
    expect(store.data.items).toHaveLength(1);
    expect(store.data.items[0].toBuy).toBe(true);
  });
  it("rename() refuses a name equivalent to another item", () => {
    const { store } = make([{ name: "Pen - Black" }, { name: "Milk" }]);
    expect(store.rename(store.data.items[1], "black pen")).toBe(false);
  });
});

describe("notes", () => {
  it("clears run notes for bought items but keeps permanent notes", () => {
    const { store } = make([{ name: "Milk", toBuy: true, got: true }, { name: "Eggs", toBuy: true }]);
    const [milk, eggs] = store.data.items;
    store.setNote(milk, " Olpers ");
    store.setRunNote(milk, "2");
    store.setRunNote(eggs, "12");
    store.finishRun();
    expect(milk.note).toBe("Olpers");
    expect(milk.runNote).toBeUndefined();
    expect(eggs.runNote).toBe("12");
  });

  it("clears run note when removed from To Buy; empty note deletes", () => {
    const { store } = make([{ name: "Milk", toBuy: true }]);
    const milk = store.data.items[0];
    store.setRunNote(milk, "2");
    store.setToBuy(milk, false);
    expect(milk.runNote).toBeUndefined();
    store.setNote(milk, "x");
    store.setNote(milk, "  ");
    expect(milk.note).toBeUndefined();
  });
});

describe("single-time items", () => {
  it("add with once sets the flag; default does not", () => {
    const { store } = make();
    store.add("Mixing bowl", true, true);
    store.add("Milk", true);
    expect(store.data.items[0].once).toBe(true);
    expect(store.data.items[1].once).toBeUndefined();
  });

  it("finishRun deletes bought once-items, keeps unticked ones and regular items", () => {
    const { store } = make([
      { name: "Bowl", toBuy: true, got: true, once: true },
      { name: "Spoon", toBuy: true, got: false, once: true },
      { name: "Milk", toBuy: true, got: true },
    ]);
    expect(store.finishRun()).toBe(2);
    expect(store.data.items.map((i) => i.name)).toEqual(["Spoon", "Milk"]);
    expect(store.data.items[1].count).toBe(1);
  });

  it("setOnce toggles and persists", () => {
    const { store, persist } = make([{ name: "Bowl" }]);
    store.setOnce(store.data.items[0], true);
    expect(store.data.items[0].once).toBe(true);
    store.setOnce(store.data.items[0], false);
    expect(store.data.items[0].once).toBeUndefined();
    expect(persist).toHaveBeenCalledTimes(2);
  });
});

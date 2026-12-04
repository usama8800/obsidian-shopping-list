import { describe, it, expect } from "vitest";
import { mergeData, parseData, serializeData } from "../src/merge";
import { Store } from "../src/store";
import type { Item, StoreData } from "../src/store";

const item = (id: string, name: string, ts: number, extra: Partial<Item> = {}): Item => ({
  id,
  name,
  count: 0,
  toBuy: false,
  got: false,
  ...extra,
  ts: { name: ts, count: ts, toBuy: ts, got: ts, ...(extra.ts ?? {}) },
});
const data = (items: Item[], deleted: { id: string; at: number }[] = []): StoreData => ({ items, deleted });
const NOW = 1_000_000;

describe("mergeData", () => {
  it("merges different fields of the same item from two devices", () => {
    const a = data([item("1", "Milk", 10, { got: true, ts: { got: 50 } })]);
    const b = data([item("1", "Milk", 10, { note: "oat", ts: { note: 60 } })]);
    const [m] = mergeData(a, b, NOW).items;
    expect(m.got).toBe(true);
    expect(m.note).toBe("oat");
  });

  it("latest change to a field wins, including removal", () => {
    const a = data([item("1", "Milk", 10, { toBuy: true, ts: { toBuy: 20 } })]);
    const b = data([item("1", "Milk", 10, { toBuy: false, ts: { toBuy: 30 } })]);
    expect(mergeData(a, b, NOW).items[0].toBuy).toBe(false);
    const c = data([item("1", "Milk", 10, { note: "x", ts: { note: 20 } })]);
    const d = data([item("1", "Milk", 10, { ts: { note: 40 } })]);
    expect(mergeData(c, d, NOW).items[0].note).toBeUndefined();
  });

  it("is commutative and idempotent", () => {
    const a = data([item("1", "Milk", 10, { count: 2, ts: { count: 20 } }), item("2", "Eggs", 5)]);
    const b = data([item("1", "Milk", 10, { count: 3, ts: { count: 30 } }), item("3", "Tea", 7)], [{ id: "2", at: 9 }]);
    const ab = mergeData(a, b, NOW);
    expect(serializeData(ab)).toBe(serializeData(mergeData(b, a, NOW)));
    expect(serializeData(mergeData(ab, ab, NOW))).toBe(serializeData(ab));
  });

  it("a deletion wins over older edits, but not over newer ones", () => {
    const stale = data([item("1", "Milk", 10)]);
    const del = data([], [{ id: "1", at: 20 }]);
    expect(mergeData(stale, del, NOW).items).toEqual([]);
    const edited = data([item("1", "Milk", 10, { note: "x", ts: { note: 30 } })]);
    const m = mergeData(edited, del, NOW);
    expect(m.items).toHaveLength(1);
    expect(m.deleted).toEqual([]);
  });

  it("collapses the same name added on two devices, keeping the higher count", () => {
    const a = data([item("a1", "Black Pen", 10, { count: 2, ts: { count: 10 } })]);
    const b = data([item("b1", "pen - black", 12, { count: 5, ts: { count: 12 } })]);
    const m = mergeData(a, b, NOW);
    expect(m.items).toHaveLength(1);
    expect(m.items[0].id).toBe("a1");
    expect(m.items[0].count).toBe(5);
    expect(m.deleted.map((t) => t.id)).toEqual(["b1"]);
    expect(serializeData(m)).toBe(serializeData(mergeData(b, a, NOW)));
  });

  it("drops old tombstones", () => {
    const m = mergeData(data([], [{ id: "x", at: 1 }]), data([]), 40 * 24 * 3600 * 1000);
    expect(m.deleted).toEqual([]);
  });
});

describe("parseData", () => {
  it("rejects garbage and round-trips", () => {
    expect(parseData("")).toBeNull();
    expect(parseData("{nope")).toBeNull();
    const d = data([item("1", "Milk", 10, { note: "x", ts: { note: 11 } })], [{ id: "2", at: 5 }]);
    expect(parseData(serializeData(d))).toEqual(d);
  });
});

describe("Store with remote merges", () => {
  it("stamps local edits and propagates removals as tombstones", () => {
    const s = new Store(null, () => {});
    s.add("Milk", true);
    const id = s.data.items[0].id;
    expect(s.data.items[0].ts?.toBuy).toBeGreaterThan(0);
    s.remove(s.data.items[0]);
    expect(s.data.deleted.map((t) => t.id)).toEqual([id]);
    s.undo();
    expect(s.data.items).toHaveLength(1);
    expect(s.data.deleted).toEqual([]);
  });

  it("applies a remote edit in place and reports changes", () => {
    const s = new Store(null, () => {});
    s.add("Milk", false);
    const it = s.data.items[0];
    const remote = data([{ ...it, got: true, ts: { ...it.ts, got: Date.now() + 1000 } }]);
    expect(s.mergeRemote(remote)).toBe(true);
    expect(s.data.items[0]).toBe(it);
    expect(it.got).toBe(true);
    expect(s.mergeRemote(remote)).toBe(false);
  });
});

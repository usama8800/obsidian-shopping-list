import type { Item, StoreData, Tombstone } from "./store";

/** Item fields that are merged independently, each with its own last-changed timestamp. */
export const FIELDS = ["name", "count", "toBuy", "got", "note", "runNote", "once", "order"] as const;
export type Field = (typeof FIELDS)[number];

/** How long a deletion marker is kept so devices that were offline can still learn about it. */
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Lowercased words of a name, ignoring punctuation and order ("Pen - Black" ~ "black pen"). */
export function tokens(name: string): string[] {
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function nameKey(name: string): string {
  return tokens(name).sort().join(" ");
}

export function maxTs(item: Item): number {
  return Math.max(0, ...FIELDS.map((f) => item.ts?.[f] ?? 0));
}

/** Field-by-field merge of two versions of the same item: the most recent change to each field wins. */
function mergeItem(a: Item, b: Item): Item {
  const out: Record<string, unknown> = { id: a.id };
  const ts: Partial<Record<Field, number>> = {};
  for (const f of FIELDS) {
    const ta = a.ts?.[f] ?? 0;
    const tb = b.ts?.[f] ?? 0;
    // Equal timestamps: pick deterministically so every device reaches the same result.
    const pickA = ta !== tb ? ta > tb : JSON.stringify(a[f]) >= JSON.stringify(b[f]);
    const src = pickA ? a : b;
    if (src[f] !== undefined) out[f] = src[f];
    const t = Math.max(ta, tb);
    if (t > 0) ts[f] = t;
  }
  out.ts = ts;
  return out as unknown as Item;
}

/** Merges two replicas. Commutative and idempotent, so devices converge whatever order they sync in. */
export function mergeData(a: StoreData, b: StoreData, now: number): StoreData {
  // Items by id, merged where both replicas have them.
  const items = new Map<string, Item>();
  for (const it of [...a.items, ...b.items]) {
    const prev = items.get(it.id);
    items.set(it.id, prev ? mergeItem(prev, it) : mergeItem(it, it));
  }

  // Deletions: a tombstone wins unless the item was edited after it (or was restored).
  const tombs = new Map<string, number>();
  for (const t of [...a.deleted, ...b.deleted]) tombs.set(t.id, Math.max(t.at, tombs.get(t.id) ?? 0));
  for (const [id, at] of tombs) {
    const it = items.get(id);
    if (!it) continue;
    if (at >= maxTs(it)) items.delete(id);
    else tombs.delete(id);
  }

  // Two devices adding the same name independently produce two ids: keep the oldest id.
  const groups = new Map<string, Item[]>();
  for (const it of [...items.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const key = nameKey(it.name);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  for (const group of groups.values()) {
    let keep = group[0];
    for (const dup of group.slice(1)) {
      const count = Math.max(keep.count, dup.count);
      const countTs = Math.max(keep.ts?.count ?? 0, dup.ts?.count ?? 0);
      keep = mergeItem(keep, dup);
      keep.count = count;
      if (countTs > 0) keep.ts = { ...keep.ts, count: countTs };
      items.delete(dup.id);
      tombs.set(dup.id, Math.max(maxTs(dup), tombs.get(dup.id) ?? 0));
    }
    items.set(keep.id, keep);
  }

  const deleted: Tombstone[] = [...tombs]
    .filter(([, at]) => now - at < TOMBSTONE_TTL_MS)
    .map(([id, at]) => ({ id, at }));
  return { items: [...items.values()], deleted };
}

/** Deterministic text form, so two devices holding the same data write identical bytes. */
export function serializeData(data: StoreData): string {
  const items = [...data.items]
    .sort((x, y) => (x.id < y.id ? -1 : 1))
    .map((it) => {
      const o: Record<string, unknown> = { id: it.id };
      for (const f of FIELDS) if (it[f] !== undefined) o[f] = it[f];
      o.ts = Object.fromEntries(FIELDS.filter((f) => it.ts?.[f] !== undefined).map((f) => [f, it.ts![f]]));
      return o;
    });
  const deleted = [...data.deleted].sort((x, y) => (x.id < y.id ? -1 : 1));
  return JSON.stringify({ version: 1, items, deleted }, null, 2) + "\n";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Parses and validates a replica. Returns null if the text isn't usable. */
export function parseData(text: string): StoreData | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  return sanitizeData(raw);
}

/** Validates untrusted data (a file or data.json). Returns null if it isn't a replica at all. */
export function sanitizeData(raw: unknown): StoreData | null {
  if (!isRecord(raw) || !Array.isArray(raw.items)) return null;
  const items: Item[] = [];
  for (const r of raw.items as unknown[]) {
    if (!isRecord(r) || typeof r.id !== "string" || typeof r.name !== "string") continue;
    const item: Item = {
      id: r.id,
      name: r.name,
      count: Number(r.count) || 0,
      toBuy: !!r.toBuy,
      got: !!r.got,
      ts: {},
    };
    if (typeof r.note === "string") item.note = r.note;
    if (typeof r.runNote === "string") item.runNote = r.runNote;
    if (r.once === true) item.once = true;
    if (typeof r.order === "number") item.order = r.order;
    if (isRecord(r.ts)) {
      for (const f of FIELDS) if (typeof r.ts[f] === "number") item.ts![f] = r.ts[f];
    }
    items.push(item);
  }
  const deleted: Tombstone[] = [];
  if (Array.isArray(raw.deleted)) {
    for (const t of raw.deleted as unknown[]) {
      if (isRecord(t) && typeof t.id === "string" && typeof t.at === "number") deleted.push({ id: t.id, at: t.at });
    }
  }
  return { items, deleted };
}

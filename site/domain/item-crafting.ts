import type { Item } from "./types";

// Every output is an alternative. Each input copy can fill only one slot in that recipe.
export function craftingOptions(items: readonly Item[], parts: readonly string[]) {
  const ready: Item[] = [];
  const missing: { item: Item; part: string }[] = [];
  for (const item of items) {
    if (item.components?.length !== 2) continue;
    const [a, b] = item.components;
    const first = parts.indexOf(a);
    if (first < 0) {
      if (parts.includes(b)) missing.push({ item, part: a });
    } else if (parts.includes(b, a === b ? first + 1 : 0)) ready.push(item);
    else missing.push({ item, part: b });
  }
  return { ready, missing };
}

export function componentQuery(query: string, names: ReadonlyMap<string, string>) {
  const terms = query.normalize("NFKC").toLowerCase().trim().split(/[+,、\s]+/);
  const ids: string[] = [];
  for (const term of terms) {
    const id = names.get(term);
    if (!id) return [];
    if (ids.filter(part => part === id).length < 2) ids.push(id);
  }
  return ids;
}

export function readComponents(value: string | undefined, components: readonly Item[]) {
  if (typeof value !== "string") return;
  const parts: string[] = [];
  for (const token of value.split(",", components.length * 2)) {
    const id = components.find(item => item.id === token)?.id;
    if (id && parts.filter(part => part === id).length < 2) parts.push(id);
  }
  if (parts.length || !value) return parts;
}

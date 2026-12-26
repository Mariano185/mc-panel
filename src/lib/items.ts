import type { Amounts } from "../../agent/minecraft-server.ts";
import names from "../../plugin/src/main/resources/items.json" with { type: "json" };

/** Cuántos se nombran en un renglón, igual que el plugin en el chat. */
const NAMED = 3;

export const isKnownItem = (item: string) => Object.hasOwn(names, item);

/** "10 bloques de diamante". Uno que no está en la tabla va con su nombre en inglés. */
function count(item: string, amount: number): string {
  const known = isKnownItem(item) ? names[item as keyof typeof names] : [item.replaceAll("_", " ")];
  return `${amount} ${amount === 1 ? known[0] : known.at(-1)}`;
}

export const fitsInList = (items: Amounts) => Object.keys(items).length <= NAMED;

/** "3 tridentes, 2 faros y 1 arco", con lo que más hay primero. Si son muchos, nombra los primeros y dice cuántos faltan. */
export function listItems(items: Amounts, named = NAMED): string {
  const all = Object.entries(items).sort(([a, much], [b, more]) => more - much || (a < b ? -1 : 1)).map(([item, amount]) => count(item, amount));
  const parts = all.slice(0, named);
  const others = all.length - parts.length;
  if (others > 0) parts.push(others === 1 ? "otra cosa" : `otras ${others} cosas`);
  const last = parts.pop()!;
  return parts.length === 0 ? last : `${parts.join(", ")} y ${last}`;
}

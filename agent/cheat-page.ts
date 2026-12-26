import type { Cheat, CheatFilter, CheatPage, CheatQuery } from "./minecraft-server.ts";
import { involved, takePage } from "./pages.ts";
import { sameName } from "./params.ts";

/** Con qué filtro se ve cada trampa. */
const FILTERS: Record<Cheat["kind"], CheatFilter> = { mode: "mode", take: "take", blocks: "blocks", op: "commands", command: "commands" };

/** Si una trampa entra en lo que se está mirando. */
export const matchesCheat = (cheat: Cheat, { player, kind }: Pick<CheatQuery, "player" | "kind">) =>
  (player === undefined || involved(cheat).some((name) => sameName(name, player))) && (kind === undefined || FILTERS[cheat.kind] === kind);

/** Arma la página pedida del historial de tramposos. */
export const cheatPage = (newestFirst: Iterable<Cheat>, { before, ...filters }: CheatQuery): CheatPage =>
  takePage(newestFirst, { before, matches: (cheat) => matchesCheat(cheat, filters) });

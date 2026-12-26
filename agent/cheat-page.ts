import type { Cheat, CheatPage, CheatQuery } from "./minecraft-server.ts";
import { takePage } from "./pages.ts";
import { sameName } from "./params.ts";

/** Si una trampa entra en lo que se está mirando. */
export const matchesCheat = (cheat: Cheat, { player, kind }: Pick<CheatQuery, "player" | "kind">) =>
  (player === undefined || sameName(cheat.player, player)) && (kind === undefined || cheat.kind === kind);

/** Arma la página pedida del historial de tramposos. */
export const cheatPage = (newestFirst: Iterable<Cheat>, { before, ...filters }: CheatQuery): CheatPage =>
  takePage(newestFirst, { before, matches: (cheat) => matchesCheat(cheat, filters) });

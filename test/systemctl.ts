import { readFileSync } from "node:fs";

/** Las salidas de ejemplo de `systemctl show`, por título. */
const samples = new Map(
  readFileSync(new URL("../agent/samples/systemctl.txt", import.meta.url), "utf8")
    .split(/^# /m)
    .slice(1)
    .map((block) => {
      const end = block.indexOf("\n");
      return [block.slice(0, end), block.slice(end + 1)];
    }),
);

const TIMES = { startedAt: "InactiveExitTimestamp", activeAt: "ActiveEnterTimestamp", endedAt: "ActiveExitTimestamp", offAt: "InactiveEnterTimestamp" };

/** Una salida de ejemplo, con las horas (en milisegundos) y los datos que necesite el test. */
export function systemctlShow(sample: string, times: Partial<Record<keyof typeof TIMES, number>> = {}, others: Record<string, string | number> = {}): string {
  let text = samples.get(sample);
  if (!text) throw new Error(`No hay un ejemplo "${sample}"`);
  const changes = { ...others, ...Object.fromEntries(Object.entries(times).map(([key, at]) => [TIMES[key as keyof typeof TIMES], `@${at / 1000}`])) };
  for (const [property, value] of Object.entries(changes)) {
    const line = new RegExp(`^${property}=.*$`, "m");
    if (!line.test(text)) throw new Error(`El ejemplo "${sample}" no tiene ${property}`);
    text = text.replace(line, `${property}=${value}`);
  }
  return text;
}

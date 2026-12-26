/** En orden: casi todos dicen ser también Chrome o Safari. */
const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"], [/OPR\//, "Opera"], [/SamsungBrowser\//, "Samsung Internet"], [/Firefox|FxiOS/, "Firefox"], [/Chrome|CriOS/, "Chrome"], [/Safari/, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"],
];

const nameIn = (known: [RegExp, string][], userAgent: string) => known.find(([pattern]) => pattern.test(userAgent))?.[1];

/** El navegador en palabras, para que cada uno reconozca los suyos: "Chrome en Windows". Lo dice el propio navegador, así que puede mentir. */
export function browserName(userAgent: string): string {
  const browser = nameIn(BROWSERS, userAgent) ?? "Un navegador";
  const system = nameIn(SYSTEMS, userAgent);
  return system ? `${browser} en ${system}` : browser;
}

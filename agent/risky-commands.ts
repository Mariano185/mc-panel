const RISKY = new Set([
  "stop", "restart", "reload", "rl", "op", "deop", "ban", "ban-ip", "banip", "tempban", "pardon", "pardon-ip",
  "unban", "kick", "kickall", "whitelist", "kill", "clear", "save-off", "sudo", "lp", "luckperms",
]);

/**
 * Avisa si un comando puede afectar a los que están jugando.
 * Es una red contra errores de tipeo, no una barrera de seguridad: con confirmación se manda igual.
 */
export function isRiskyCommand(command: string): boolean {
  const words = command.trim().replace(/^\//, "").toLowerCase().split(/\s+/);
  const name = words[0]?.replace(/^[^:]+:/, "") ?? "";
  if (name === "execute") {
    const run = words.indexOf("run");
    return run !== -1 && isRiskyCommand(words.slice(run + 1).join(" "));
  }
  return RISKY.has(name);
}

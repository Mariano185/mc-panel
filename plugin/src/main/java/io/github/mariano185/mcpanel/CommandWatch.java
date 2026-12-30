package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Set;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;

/**
 * Los comandos que dan cosas, dan efectos o dejan volar. La lista es cerrada, así que una contraseña escrita en otro
 * comando nunca llega al archivo. No van al chat.
 */
final class CommandWatch implements Listener {
  private static final Set<String> CHEATS = Set.of("give", "item", "xp", "experience", "enchant", "effect", "fly", "god");
  /** Entra de sobra lo que hace falta para saber qué se dio. */
  private static final int MAX_ARGS = 120;

  private final CheatLog log;
  private final CommandAccess access;

  CommandWatch(CheatLog log, CommandAccess access) {
    this.log = log;
    this.access = access;
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onCommand(PlayerCommandPreprocessEvent event) {
    var typed = access.read(event.getMessage());
    if (CHEATS.contains(typed.name()) && access.canUse(event.getPlayer(), typed)) log.note("command", event.getPlayer().getName(), describe(typed));
  }

  void onConsole(ConsoleCommand used) {
    if (!CHEATS.contains(used.command().name())) return;
    var detail = describe(used.command());
    used.explain(detail);
    log.note("command", null, detail);
  }

  private static JsonObject describe(TypedCommand typed) {
    var detail = new JsonObject();
    detail.addProperty("command", typed.name());
    detail.addProperty("args", shorten(typed.args(), MAX_ARGS));
    if (typed.labels().size() > 1) detail.addProperty("execute", true);
    return detail;
  }

  static String shorten(String text, int max) {
    return text.length() > max ? text.substring(0, max) + "…" : text;
  }
}

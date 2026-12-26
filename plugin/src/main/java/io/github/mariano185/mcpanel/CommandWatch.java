package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Set;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;

/**
 * Los comandos que dan cosas, dan efectos o dejan volar. La lista es cerrada: ningún otro se anota, así que una contraseña escrita
 * en un comando nunca llega al archivo. No va al chat.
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
    var typed = TypedCommand.parse(event.getMessage());
    if (!CHEATS.contains(typed.name()) || !access.canUse(event.getPlayer(), typed)) return;
    var detail = new JsonObject();
    detail.addProperty("command", typed.name());
    var args = typed.args();
    detail.addProperty("args", args.length() > MAX_ARGS ? args.substring(0, MAX_ARGS) + "…" : args);
    if (typed.labels().size() > 1) detail.addProperty("execute", true);
    log.note("command", event.getPlayer().getName(), detail);
  }
}

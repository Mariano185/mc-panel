package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Locale;
import org.bukkit.GameMode;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerGameModeChangeEvent;

/** Quién se pone en creativo o espectador, y cuándo vuelve. */
final class ModeWatch implements Listener {
  private final CheatLog log;

  ModeWatch(CheatLog log) {
    this.log = log;
  }

  /** Va último y solo si nadie lo canceló: lo que se anota es lo que pasó. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onChange(PlayerGameModeChangeEvent event) {
    var player = event.getPlayer();
    var from = player.getGameMode();
    var to = event.getNewGameMode();
    if (from == to || (!isCheat(from) && !isCheat(to))) return;

    var detail = new JsonObject();
    detail.addProperty("mode", nameOf(to));
    if (isCheat(from)) {
      detail.addProperty("from", nameOf(from));
    }
    log.note("mode", player.getName(), detail);
    log.announce(player.getName() + (isCheat(to) ? " se pasó a " : " volvió a ") + inSpanish(to));
  }

  private static boolean isCheat(GameMode mode) {
    return mode == GameMode.CREATIVE || mode == GameMode.SPECTATOR;
  }

  private static String nameOf(GameMode mode) {
    return mode.name().toLowerCase(Locale.ROOT);
  }

  private static String inSpanish(GameMode mode) {
    return switch (mode) {
      case CREATIVE -> "creativo";
      case SPECTATOR -> "espectador";
      case SURVIVAL -> "supervivencia";
      case ADVENTURE -> "aventura";
    };
  }
}

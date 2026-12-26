package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Locale;
import org.bukkit.GameMode;
import org.bukkit.NamespacedKey;
import org.bukkit.Statistic;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.persistence.PersistentDataType;

/** Quién se pone en creativo o espectador, y cuándo vuelve. */
final class ModeWatch implements Listener {
  private static final int TICKS_PER_SECOND = 20;
  /** Cuánto llevaba jugado al ponerse en ese modo. El juego lo guarda con el jugador, así que sobrevive a un reinicio. */
  private static final NamespacedKey SINCE = new NamespacedKey("mc_panel", "cheat_mode_since");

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
      detail.addProperty("seconds", secondsSince(player));
    }
    log.note("mode", player.getName(), detail);
    log.announce(player.getName() + (isCheat(to) ? " se pasó a " : " volvió a ") + inSpanish(to));

    if (isCheat(to)) start(player);
    else player.getPersistentDataContainer().remove(SINCE);
  }

  @EventHandler(priority = EventPriority.MONITOR)
  void onJoin(PlayerJoinEvent event) {
    var player = event.getPlayer();
    var mode = player.getGameMode();
    if (!isCheat(mode)) return;
    if (player.getPersistentDataContainer().get(SINCE, PersistentDataType.INTEGER) == null) start(player);
    var detail = new JsonObject();
    detail.addProperty("mode", nameOf(mode));
    detail.addProperty("joined", true);
    log.note("mode", player.getName(), detail);
    log.announce(player.getName() + " entró en " + inSpanish(mode));
  }

  private static void start(Player player) {
    player.getPersistentDataContainer().set(SINCE, PersistentDataType.INTEGER, ticksPlayed(player));
  }

  /** Cuenta solo lo jugado: si salió y volvió otro día, ese tiempo no estuvo en creativo. */
  private static int secondsSince(Player player) {
    var since = player.getPersistentDataContainer().get(SINCE, PersistentDataType.INTEGER);
    return since == null ? 0 : Math.max(0, ticksPlayed(player) - since) / TICKS_PER_SECOND;
  }

  /** El nombre engaña: son los ticks jugados, no los minutos. */
  private static int ticksPlayed(Player player) {
    return player.getStatistic(Statistic.PLAY_ONE_MINUTE);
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

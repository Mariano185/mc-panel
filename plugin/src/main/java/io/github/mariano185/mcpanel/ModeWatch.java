package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Locale;
import java.util.function.Consumer;
import java.util.function.IntSupplier;
import org.bukkit.GameMode;
import org.bukkit.NamespacedKey;
import org.bukkit.Statistic;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.persistence.PersistentDataType;

/** Quién se pone en creativo o espectador, y cuándo vuelve. */
final class ModeWatch implements Listener {
  private static final int TICKS_PER_SECOND = 20;
  /** En qué modo está y cuánto llevaba jugado al ponerse. El juego lo guarda con el jugador, así que sobrevive a un reinicio. */
  private static final NamespacedKey MODE = new NamespacedKey("mc_panel", "cheat_mode");
  private static final NamespacedKey SINCE = new NamespacedKey("mc_panel", "cheat_mode_since");

  private final CheatLog log;
  private final Consumer<Player> beforeLeaving;
  private final IntSupplier currentTick;
  /** El último {@code gamemode} de la consola, y en qué tick llegó. El juego lo hace ahí mismo. */
  private ConsoleCommand fromConsole;
  private int consoleTick;

  /** {@code beforeLeaving} anota lo que haya hecho en ese modo, para que quede antes que la vuelta. */
  ModeWatch(CheatLog log, Consumer<Player> beforeLeaving, IntSupplier currentTick) {
    this.log = log;
    this.beforeLeaving = beforeLeaving;
    this.currentTick = currentTick;
  }

  void onConsole(ConsoleCommand used) {
    fromConsole = used.command().name().equals("gamemode") ? used : null;
    consoleTick = currentTick.getAsInt();
  }

  /** El cambio que venga después es por este comando, no por el de la consola. */
  @EventHandler(priority = EventPriority.MONITOR)
  void onCommand(PlayerCommandPreprocessEvent event) {
    fromConsole = null;
  }

  /** Va último y solo si nadie lo canceló: lo que se anota es lo que pasó. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onChange(PlayerGameModeChangeEvent event) {
    var player = event.getPlayer();
    // Si es igual, el juego se lo cambió mientras lo cargaba: eso se ve al entrar.
    if (player.getGameMode() != event.getNewGameMode()) change(player, player.getGameMode(), event.getNewGameMode());
  }

  @EventHandler(priority = EventPriority.MONITOR)
  void onJoin(PlayerJoinEvent event) {
    var player = event.getPlayer();
    var mode = player.getGameMode();
    var before = savedMode(player);
    if (!isCheat(mode)) {
      // Salió en creativo y el server no lo dejó entrar así.
      if (before != null) change(player, before, mode);
      return;
    }
    if (before != mode) start(player, mode);
    var detail = new JsonObject();
    detail.addProperty("mode", nameOf(mode));
    detail.addProperty("joined", true);
    log.note("mode", player.getName(), detail);
    log.announce(player.getName() + " entró en " + inSpanish(mode));
  }

  private void change(Player player, GameMode from, GameMode to) {
    if (!isCheat(from) && !isCheat(to)) return;
    var detail = new JsonObject();
    detail.addProperty("mode", nameOf(to));
    if (isCheat(from)) {
      beforeLeaving.accept(player);
      detail.addProperty("from", nameOf(from));
      detail.addProperty("seconds", secondsSince(player));
    }
    var console = consoleTick == currentTick.getAsInt() ? fromConsole : null;
    if (console != null) console.explain(detail);
    log.note("mode", player.getName(), detail);
    var how = !isCheat(to) ? " volvió a " : console == null ? " se pasó a " : " quedó en ";
    log.announce(player.getName() + how + inSpanish(to) + (console == null ? "" : " desde la consola"));

    if (isCheat(to)) start(player, to);
    else forget(player);
  }

  private static void start(Player player, GameMode mode) {
    player.getPersistentDataContainer().set(MODE, PersistentDataType.STRING, mode.name());
    player.getPersistentDataContainer().set(SINCE, PersistentDataType.INTEGER, ticksPlayed(player));
  }

  private static void forget(Player player) {
    player.getPersistentDataContainer().remove(MODE);
    player.getPersistentDataContainer().remove(SINCE);
  }

  /** En qué modo de trampa estaba la última vez que se lo vio, o null si en ninguno. */
  private static GameMode savedMode(Player player) {
    var name = player.getPersistentDataContainer().get(MODE, PersistentDataType.STRING);
    return name == null ? null : GameMode.valueOf(name);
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

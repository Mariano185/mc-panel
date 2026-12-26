package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.NamespacedKey;
import org.bukkit.Statistic;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.persistence.PersistentDataContainer;
import org.mockito.Mockito;

/** Un juego de mentira: le cuenta al plugin lo que pasa, y junta lo que dice en el chat y lo que anota. */
final class FakeGame {
  private static final int TICKS_PER_SECOND = 20;

  private final List<String> chat = new ArrayList<>();
  private final List<String> notes = new ArrayList<>();
  private final CheatLog log;
  private ModeWatch modes;

  FakeGame() {
    log = new CheatLog((type, player, detail) -> notes.add(type + " " + player + " " + detail), this::hear);
    restart();
  }

  /** Lo que se anota va a otro lado, como el archivo de verdad. */
  FakeGame(CheatLog.Notes file) {
    log = new CheatLog(file, this::hear);
    restart();
  }

  private void hear(Component message) {
    chat.add(PlainTextComponentSerializer.plainText().serialize(message));
  }

  FakePlayer join(String name, GameMode mode) {
    var player = new FakePlayer(name, mode);
    player.joinAgain();
    return player;
  }

  /** Como al reiniciar el server: el plugin arranca de cero. */
  void restart() {
    modes = new ModeWatch(log);
  }

  void expectChat(String... expected) {
    assertEquals(List.of(expected), chat);
  }

  void expectNotes(String... expected) {
    assertEquals(List.of(expected), notes);
  }

  final class FakePlayer {
    private final Player player = mock(Player.class);
    private GameMode mode;
    private int ticksPlayed = 1234;

    private FakePlayer(String name, GameMode mode) {
      this.mode = mode;
      var data = savedData();
      when(player.getName()).thenReturn(name);
      when(player.getGameMode()).thenAnswer(_ -> this.mode);
      when(player.getStatistic(Statistic.PLAY_ONE_MINUTE)).thenAnswer(_ -> ticksPlayed);
      when(player.getPersistentDataContainer()).thenReturn(data);
    }

    void joinAgain() {
      modes.onJoin(new PlayerJoinEvent(player, Component.empty()));
    }

    /** Con {@code force-gamemode}, el juego le cambia el modo mientras lo carga: cuando avisa, ya lo tiene cambiado. */
    void joinAgainForcedTo(GameMode forced) {
      mode = forced;
      modes.onChange(new PlayerGameModeChangeEvent(player, forced, PlayerGameModeChangeEvent.Cause.DEFAULT_GAMEMODE, null));
      joinAgain();
    }

    /** Como en el juego: primero avisa y después cambia. */
    void changeMode(GameMode next) {
      modes.onChange(new PlayerGameModeChangeEvent(player, next, PlayerGameModeChangeEvent.Cause.COMMAND, null));
      mode = next;
    }

    void play(int seconds) {
      ticksPlayed += seconds * TICKS_PER_SECOND;
    }
  }

  /** Lo que el juego guarda con cada jugador, aunque salga o se reinicie el server. */
  private static PersistentDataContainer savedData() {
    Map<NamespacedKey, Object> values = new HashMap<>();
    var data = mock(PersistentDataContainer.class);
    when(data.get(any(NamespacedKey.class), any())).thenAnswer(call -> values.get(call.<NamespacedKey>getArgument(0)));
    Mockito.doAnswer(call -> values.put(call.getArgument(0), call.getArgument(2))).when(data).set(any(NamespacedKey.class), any(), any());
    Mockito.doAnswer(call -> values.remove(call.<NamespacedKey>getArgument(0))).when(data).remove(any(NamespacedKey.class));
    return data;
  }
}

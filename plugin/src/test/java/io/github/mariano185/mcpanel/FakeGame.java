package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.entity.Player;
import org.bukkit.event.player.PlayerGameModeChangeEvent;

/** Un juego de mentira: le cuenta al plugin lo que pasa, y junta lo que dice en el chat y lo que anota. */
final class FakeGame {
  private final List<String> chat = new ArrayList<>();
  private final List<String> notes = new ArrayList<>();
  private final CheatLog log =
      new CheatLog(
          (type, player, detail) -> notes.add(type + " " + player + " " + detail),
          message -> chat.add(PlainTextComponentSerializer.plainText().serialize(message)));
  private final ModeWatch modes = new ModeWatch(log);

  FakePlayer join(String name, GameMode mode) {
    return new FakePlayer(name, mode);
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

    private FakePlayer(String name, GameMode mode) {
      this.mode = mode;
      when(player.getName()).thenReturn(name);
      when(player.getGameMode()).thenAnswer(_ -> this.mode);
    }

    /** Como en el juego: primero avisa y después cambia. */
    void changeMode(GameMode next) {
      modes.onChange(new PlayerGameModeChangeEvent(player, next, PlayerGameModeChangeEvent.Cause.COMMAND, null));
      mode = next;
    }
  }
}

package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.bukkit.GameMode;
import org.junit.jupiter.api.Test;

class ModeWatchTest {
  private final FakeGame game = new FakeGame();

  @Test
  void avisaYAnotaElPaseACreativoYLaVuelta() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.CREATIVE);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro se pasó a creativo", "ElZorro volvió a supervivencia");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"creative\"}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\"}");
  }

  @Test
  void espectadorTambienCuentaYPasarDeUnoAOtroSeAnota() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.SPECTATOR);
    zorro.changeMode(GameMode.CREATIVE);
    zorro.changeMode(GameMode.ADVENTURE);
    game.expectChat("ElZorro se pasó a espectador", "ElZorro se pasó a creativo", "ElZorro volvió a aventura");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"spectator\"}",
        "mode ElZorro {\"mode\":\"creative\",\"from\":\"spectator\"}",
        "mode ElZorro {\"mode\":\"adventure\",\"from\":\"creative\"}");
  }

  @Test
  void unCambioQueNoEsTrampaNiUnaVueltaNoSeAnota() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.ADVENTURE);
    zorro.changeMode(GameMode.SURVIVAL);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat();
    game.expectNotes();
  }
}

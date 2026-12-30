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
    zorro.play(12);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro se pasó a creativo", "ElZorro volvió a supervivencia");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"creative\"}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":12}");
  }

  @Test
  void siFuePorLaConsolaSeAnotaElComando() {
    game.addCommands("gamemode", "execute");
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    game.typeInConsole("gamemode creative ElZorro");
    zorro.changeMode(GameMode.CREATIVE);
    zorro.play(12);
    game.after(1);
    game.sendByRcon("execute as ElZorro run gamemode survival");
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro quedó en creativo desde la consola", "ElZorro volvió a supervivencia desde la consola");
    game.expectNotes(
        FakeGame.arrival(1, "gamemode creative ElZorro"),
        "mode ElZorro {\"mode\":\"creative\",\"console\":true,\"typed\":\"gamemode creative ElZorro\",\"order\":\"" + FakeGame.order(1) + "\"}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":12,\"console\":true,\"typed\":\"execute as ElZorro run gamemode survival\"}");
  }

  @Test
  void loQueNoHizoLaConsolaNoSeLeCarga() {
    game.addCommands("gamemode", "list");
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    game.typeInConsole("gamemode creative Lunita22");
    zorro.type("/gamemode creative");
    zorro.changeMode(GameMode.CREATIVE);
    game.typeInConsole("gamemode creative Lunita22");
    game.after(1);
    zorro.changeMode(GameMode.SPECTATOR);
    game.typeInConsole("list");
    zorro.changeMode(GameMode.CREATIVE);
    game.runInCommandBlock("gamemode survival @a");
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro se pasó a creativo", "ElZorro se pasó a espectador", "ElZorro se pasó a creativo", "ElZorro volvió a supervivencia");
  }

  @Test
  void espectadorTambienCuentaYPasarDeUnoAOtroSeAnota() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.SPECTATOR);
    zorro.play(40);
    zorro.changeMode(GameMode.CREATIVE);
    zorro.play(3);
    zorro.changeMode(GameMode.ADVENTURE);
    game.expectChat("ElZorro se pasó a espectador", "ElZorro se pasó a creativo", "ElZorro volvió a aventura");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"spectator\"}",
        "mode ElZorro {\"mode\":\"creative\",\"from\":\"spectator\",\"seconds\":40}",
        "mode ElZorro {\"mode\":\"adventure\",\"from\":\"creative\",\"seconds\":3}");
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

  @Test
  void quienEntraEstandoYaEnCreativoTambienSeAnotaYNoPierdeElTiempoDeAntes() {
    game.join("Lunita22", GameMode.SURVIVAL);
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.CREATIVE);
    zorro.play(60);
    // Sale, o se reinicia el server: el plugin arranca de cero.
    game.restart();
    zorro.joinAgain();
    zorro.play(5);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro se pasó a creativo", "ElZorro entró en creativo", "ElZorro volvió a supervivencia");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"creative\"}",
        "mode ElZorro {\"mode\":\"creative\",\"joined\":true}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":65}");
  }

  @Test
  void siElServerLoDevuelveASupervivenciaAlEntrarTambienEsUnaVuelta() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.changeMode(GameMode.CREATIVE);
    zorro.play(30);
    zorro.joinAgainForcedTo(GameMode.SURVIVAL);
    zorro.joinAgain();
    game.expectChat("ElZorro se pasó a creativo", "ElZorro volvió a supervivencia");
    game.expectNotes(
        "mode ElZorro {\"mode\":\"creative\"}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":30}");
  }

  @Test
  void siYaEstabaEnCreativoAntesDeInstalarElPluginCuentaDesdeQueEntro() {
    var zorro = game.join("ElZorro", GameMode.CREATIVE);
    zorro.play(7);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectNotes(
        "mode ElZorro {\"mode\":\"creative\",\"joined\":true}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":7}");
  }
}

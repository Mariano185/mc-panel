package io.github.mariano185.mcpanel;

import org.bukkit.GameMode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class OpWatchTest {
  private final FakeGame game = new FakeGame();
  private FakeGame.FakePlayer amargo;

  @BeforeEach
  void unoQueYaTieneOp() {
    game.addCommands("op", "deop", "execute");
    amargo = game.join("MateAmargo", GameMode.SURVIVAL);
    amargo.allow("minecraft.command.op", "minecraft.command.deop", "minecraft.command.execute");
    game.op("MateAmargo");
    game.after(1);
  }

  @Test
  void losQueYaTeniaElServerNoSonUnaNovedad() {
    game.expectNotes();
    game.expectChat();
  }

  @Test
  void diceQuienLoDioYQuienLoSaco() {
    amargo.type("/op lunita22");
    game.op("Lunita22");
    game.after(1);
    amargo.type("/minecraft:execute run minecraft:deop Lunita22");
    game.deop("Lunita22");
    game.after(1);
    amargo.type("/deop MateAmargo");
    game.deop("MateAmargo");
    game.after(1);
    game.expectNotes(
        "op MateAmargo {\"given\":true,\"to\":\"Lunita22\"}", "op MateAmargo {\"given\":false,\"to\":\"Lunita22\"}", "op MateAmargo {\"given\":false,\"to\":\"MateAmargo\"}");
    game.expectChat("MateAmargo le dio op a Lunita22", "MateAmargo le sacó el op a Lunita22", "MateAmargo se sacó el op");
  }

  @Test
  void desdeLaConsolaODesdeRconEsLaConsola() {
    game.typeInConsole("op Lunita22");
    game.op("Lunita22");
    game.after(1);
    game.sendByRcon("deop Lunita22");
    game.deop("Lunita22");
    game.after(1);
    game.expectNotes(
        FakeGame.arrival(1, "op Lunita22"),
        "op Lunita22 {\"given\":true,\"console\":true,\"typed\":\"op Lunita22\",\"order\":\"" + FakeGame.order(1) + "\"}",
        "op Lunita22 {\"given\":false,\"console\":true,\"typed\":\"deop Lunita22\"}");
    game.expectChat("Lunita22 recibió op desde la consola", "Lunita22 perdió el op desde la consola");
  }

  @Test
  void siNoCambiaNadaSeAnotaSoloQueLlego() {
    game.typeInConsole("op MateAmargo");
    game.sendByRcon("op MateAmargo");
    game.after(1);
    game.expectNotes(FakeGame.arrival(1, "op MateAmargo"));
    game.expectChat();
  }

  @Test
  void sinElComandoTambienSeDetectaPeroNoSeSabeQuienFue() {
    game.op("Lunita22");
    game.after(1);
    game.runInCommandBlock("op ElZorro");
    game.op("ElZorro");
    game.after(1);
    game.deop("Lunita22");
    game.after(1);
    game.expectNotes("op Lunita22 {\"given\":true}", "op ElZorro {\"given\":true}", "op Lunita22 {\"given\":false}");
    game.expectChat("Lunita22 quedó como op", "ElZorro quedó como op", "Lunita22 dejó de ser op");
  }

  @Test
  void noSeLeEchaLaCulpaAOtro() {
    // No podía, o ya era op: el comando no hizo nada.
    game.join("Cactus_7", GameMode.SURVIVAL).type("/op Lunita22");
    amargo.type("/op ElZorro");
    game.op("Lunita22");
    game.after(1);
    // Fue hace mucho.
    game.after(5);
    game.op("ElZorro");
    game.after(1);
    game.expectNotes("op Lunita22 {\"given\":true}", "op ElZorro {\"given\":true}");
  }

  @Test
  void dosComandosSeguidosNoSeMezclan() {
    amargo.type("/op Lunita22");
    game.op("Lunita22");
    game.typeInConsole("op Lunita22");
    amargo.type("/deop Lunita22");
    game.deop("Lunita22");
    game.after(1);
    game.expectChat("MateAmargo le dio op a Lunita22", "MateAmargo le sacó el op a Lunita22");
  }

  @Test
  void unComandoParaVariosValeParaTodos() {
    amargo.type("/op @a");
    game.op("Lunita22");
    game.op("ElZorro");
    game.after(1);
    game.expectChat("MateAmargo le dio op a Lunita22", "MateAmargo le dio op a ElZorro");
  }

  @Test
  void loQueCambioConElServerApagadoSeVeAlPrenderlo() {
    amargo.type("/op ElZorro");
    game.op("ElZorro");
    game.stop();
    game.expectChat("MateAmargo le dio op a ElZorro");
    game.forget();
    game.op("Lunita22");
    game.restart();
    game.after(1);
    game.expectNotes("op Lunita22 {\"given\":true}");
    game.expectChat("Lunita22 quedó como op");
  }
}

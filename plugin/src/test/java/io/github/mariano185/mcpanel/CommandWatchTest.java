package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.bukkit.GameMode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class CommandWatchTest {
  private final FakeGame game = new FakeGame();
  private FakeGame.FakePlayer amargo;

  @BeforeEach
  void unJugadorQuePuedeTodo() {
    game.addCommands("give", "item", "xp", "experience", "enchant", "effect", "tp", "gamemode", "execute", "return", "say", "msg");
    game.addPluginCommand("Essentials", "fly");
    game.addPluginCommand("Essentials", "god");
    game.addPluginCommand("AuthMe", "login");
    amargo = game.join("MateAmargo", GameMode.SURVIVAL);
    for (var name : new String[] {"give", "item", "xp", "experience", "enchant", "effect", "tp", "gamemode", "execute", "return", "say", "msg"}) amargo.allow("minecraft.command." + name);
    amargo.allow("essentials.fly", "essentials.god", "authme.login");
  }

  private static String note(String command, String args) {
    return "command MateAmargo {\"command\":\"" + command + "\",\"args\":\"" + args + "\"}";
  }

  @Test
  void anotaCadaComandoDeLaListaSinAvisarEnElChat() {
    amargo.type("/give @s diamond 3");
    amargo.type("/item replace entity @s armor.head with elytra");
    amargo.type("/xp add @s 30 levels");
    amargo.type("/experience add @s 30");
    amargo.type("/enchant @s sharpness 5");
    amargo.type("/effect give @s speed 60");
    amargo.type("/fly");
    amargo.type("/god");
    game.expectNotes(
        note("give", "@s diamond 3"), note("item", "replace entity @s armor.head with elytra"), note("xp", "add @s 30 levels"), note("experience", "add @s 30"),
        note("enchant", "@s sharpness 5"), note("effect", "give @s speed 60"), note("fly", ""), note("god", ""));
    game.expectChat();
  }

  @Test
  void tambienConElNombreDelPluginOAdentroDeExecute() {
    amargo.type("/minecraft:give @s diamond");
    amargo.type("/Essentials:FLY");
    amargo.type("/GIVE   @s diamond ");
    amargo.type("/execute as Lunita22 at @s run give @s diamond");
    amargo.type("/minecraft:execute run execute as @a run minecraft:effect give @s speed");
    game.expectNotes(
        note("give", "@s diamond"), note("fly", ""), note("give", "@s diamond"),
        "command MateAmargo {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true}",
        "command MateAmargo {\"command\":\"effect\",\"args\":\"give @s speed\",\"execute\":true}");
  }

  @Test
  void desdeLaConsolaSeAnotaEnteroYConSuNumero() {
    game.typeInConsole("give MateAmargo diamond 3");
    game.typeInConsole(" /minecraft:effect give @a speed ");
    game.typeInConsole("execute as MateAmargo run give @s diamond");
    game.expectNotes(
        "command null {\"command\":\"give\",\"args\":\"MateAmargo diamond 3\",\"console\":true,\"typed\":\"give MateAmargo diamond 3\",\"order\":\"" + FakeGame.order(1) + "\"}",
        "command null {\"command\":\"effect\",\"args\":\"give @a speed\",\"console\":true,\"typed\":\"minecraft:effect give @a speed\",\"order\":\"" + FakeGame.order(2) + "\"}",
        "command null {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true,\"console\":true,\"typed\":\"execute as MateAmargo run give @s diamond\",\"order\":\"" + FakeGame.order(3) + "\"}");
  }

  @Test
  void desdeLaConsolaCuentaTodaLaLista() {
    var expected = new ArrayList<String>();
    for (var command : List.of("give", "item", "xp", "experience", "enchant", "effect", "fly", "god")) {
      game.sendByRcon(command + " MateAmargo");
      expected.add("command null {\"command\":\"" + command + "\",\"args\":\"MateAmargo\",\"console\":true,\"typed\":\"" + command + " MateAmargo\"}");
    }
    game.expectNotes(expected.toArray(String[]::new));
  }

  @Test
  void loQueHaceReturnTambienSeAnota() {
    amargo.type("/return run give @s diamond");
    game.sendByRcon("execute as @a run return run give @s diamond");
    amargo.type("/return 1");
    game.expectNotes(
        "command MateAmargo {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true}",
        "command null {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true,\"console\":true,\"typed\":\"execute as @a run return run give @s diamond\"}");
  }

  @Test
  void porRconSeAnotaSinNumero() {
    game.sendByRcon("give MateAmargo diamond 3");
    game.expectNotes("command null {\"command\":\"give\",\"args\":\"MateAmargo diamond 3\",\"console\":true,\"typed\":\"give MateAmargo diamond 3\"}");
  }

  @Test
  void unBloqueDeComandosNoSeAnota() {
    game.runInCommandBlock("give @a diamond");
    game.runInCommandBlock("execute as @a run effect give @s speed");
    game.expectNotes();
  }

  @Test
  void deLaConsolaTampocoLleganOtrosNiLosQueNoExisten() {
    for (var command : new String[] {"login secreto", "authme:login secreto", "say give @a diamond", "execute run say run give secreto", "otro:give @a diamond", "list", ""}) {
      game.typeInConsole(command);
      game.sendByRcon(command);
    }
    game.expectNotes();
  }

  @Test
  void otroRunAdentroDeExecuteNoLoEsconde() {
    var note = "command MateAmargo {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true}";
    amargo.type("/execute if entity @s[name=!\"x run say y\"] run give @s diamond");
    amargo.type("/execute if entity @s[nbt={a:'\\' run say ]'}] run give @s diamond");
    amargo.type("/execute store result storage a:b run int 1 run give @s diamond");
    game.expectNotes(note, note, note);
  }

  @Test
  void sinPermisoNoSeAnota() {
    var lunita = game.join("Lunita22", GameMode.SURVIVAL);
    lunita.type("/give @s diamond 3");
    lunita.type("/fly");
    lunita.allow("minecraft.command.give");
    // Puede dar cosas, pero no usar execute.
    lunita.type("/execute as @a run give @s diamond");
    // Un comando que no existe.
    amargo.type("/otro:give @s diamond");
    game.expectNotes();
    lunita.type("/give @s diamond 3");
    game.expectNotes("command Lunita22 {\"command\":\"give\",\"args\":\"@s diamond 3\"}");
  }

  @Test
  void unoDePluginSePuedeUsarConElPermisoDeCualquieraDeLasDosFormasComunes() {
    game.addPluginCommand("OtroPlugin", "fly");
    var lunita = game.join("Lunita22", GameMode.SURVIVAL);
    lunita.allow("otroplugin.command.fly");
    lunita.type("/fly");
    game.expectNotes("command Lunita22 {\"command\":\"fly\",\"args\":\"\"}");
  }

  @Test
  void ningunOtroComandoLlegaAlArchivo() {
    amargo.type("/tp Lunita22");
    amargo.type("/login secreto");
    amargo.type("/authme:login secreto");
    amargo.type("/gamemode creative");
    amargo.type("/execute as @a run tp @s MateAmargo");
    amargo.type("/execute run say anda a correr run give @s secreto");
    amargo.type("/msg Lunita22 /give secreto");
    amargo.type("/execute as @a");
    amargo.type("/");
    amargo.type("/ give @s diamond");
    game.expectNotes();
  }

  @Test
  void unoArmadoParaTardarNoFrenaElJuego() {
    // Mucho más largo que lo que deja el juego, para que se note.
    assertTimeoutPreemptively(Duration.ofSeconds(5), () -> {
      amargo.type("/execute " + "run ".repeat(200_000));
      amargo.type("/" + "execute run ".repeat(50_000) + "give @s diamond");
    });
    game.expectNotes("command MateAmargo {\"command\":\"give\",\"args\":\"@s diamond\",\"execute\":true}");
  }

  @Test
  void unoLarguisimoSeCorta() {
    amargo.type("/give @s " + "a".repeat(250));
    game.expectNotes(note("give", "@s " + "a".repeat(117) + "…"));
  }
}

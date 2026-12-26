package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;

import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import java.util.logging.Logger;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** El archivo de ejemplo es lo que el plugin escribe de verdad. Con ese mismo archivo se prueba el agente del panel. */
class ExampleTest {
  private static final String FILE = "cheats-2026-12.jsonl";

  @TempDir Path dir;
  private Instant now = Instant.parse("2026-12-22T21:02:13.408Z");
  private int ids;

  private void after(int seconds) {
    now = now.plusSeconds(seconds);
  }

  @Test
  void escribeElArchivoDeEjemplo() throws IOException {
    try (var file = new CheatFile(dir, () -> now, () -> new UUID(0x4000L, 0x8000000000000000L + ++ids).toString(), Logger.getAnonymousLogger())) {
      var game = new FakeGame(file::add);
      file.add("started", null, new JsonObject());
      var cactus = game.join("Cactus_7", GameMode.SURVIVAL);
      after(20_924);
      cactus.changeMode(GameMode.CREATIVE);
      after(20);
      cactus.put(36, Material.TOTEM_OF_UNDYING, 1);
      cactus.put(37, Material.GUNPOWDER, 64);
      game.after(3);
      cactus.place(Material.GLASS, 12);
      cactus.dig(Material.STONE, 30);
      cactus.dig(Material.DIRT, 4);
      cactus.play(40);
      after(20);
      cactus.changeMode(GameMode.SURVIVAL);

      after(310_000);
      file.add("started", null, new JsonObject());
      game.restart();
      var lunita = game.join("Lunita22", GameMode.SPECTATOR);
      lunita.play(12);
      after(12);
      lunita.changeMode(GameMode.SURVIVAL);
      after(600);
      game.join("ElZorro", GameMode.SURVIVAL).changeMode(GameMode.CREATIVE);
      after(60);
      game.addCommands("give");
      var amargo = game.join("MateAmargo", GameMode.SURVIVAL);
      amargo.allow("minecraft.command.give");
      amargo.type("/give @s golden_apple 3");
      after(60);
      game.addCommands("op");
      amargo.allow("minecraft.command.op");
      amargo.type("/op Lunita22");
      game.op("Lunita22");
      game.after(1);
    }
    assertEquals(Files.readString(Path.of("example", FILE)), Files.readString(dir.resolve(FILE)));
  }
}

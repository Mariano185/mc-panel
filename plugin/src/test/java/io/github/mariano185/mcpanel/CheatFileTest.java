package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTimeout;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.logging.Logger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class CheatFileTest {
  @TempDir Path dir;
  private Instant now = Instant.parse("2026-12-26T18:34:05.120Z");
  private int ids;

  private CheatFile open() {
    return new CheatFile(dir, () -> now, () -> "id-" + ++ids, Logger.getAnonymousLogger());
  }

  private List<String> lines(String month) throws IOException {
    return Files.readAllLines(dir.resolve("cheats-" + month + ".jsonl"));
  }

  @Test
  void escribeUnaLineaPorHechoConTodoLoQueHaceFalta() throws IOException {
    try (var file = open()) {
      var detail = new JsonObject();
      detail.addProperty("mode", "creative");
      file.add("mode", "ElZorro", detail);
      file.add("started", null, new JsonObject());
    }
    assertEquals(
        List.of(
            "{\"id\":\"id-1\",\"at\":1798310045120,\"type\":\"mode\",\"player\":\"ElZorro\",\"detail\":{\"mode\":\"creative\"}}",
            "{\"id\":\"id-2\",\"at\":1798310045120,\"type\":\"started\",\"detail\":{}}"),
        lines("2026-12"));
  }

  @Test
  void usaUnArchivoPorMesYAlReiniciarSigueAlFinal() throws IOException {
    try (var file = open()) {
      file.add("started", null, new JsonObject());
    }
    try (var file = open()) {
      file.add("started", null, new JsonObject());
      now = Instant.parse("2027-01-01T00:00:00Z");
      file.add("started", null, new JsonObject());
    }
    assertEquals(2, lines("2026-12").size());
    assertEquals(1, lines("2027-01").size());
  }

  @Test
  void siLaUltimaLineaQuedoCortadaNoSePegaConLaQueSigue() throws IOException {
    Files.writeString(dir.resolve("cheats-2026-12.jsonl"), "{\"id\":\"a\"}\n{\"id\":\"b");
    try (var file = open()) {
      file.add("started", null, new JsonObject());
    }
    var lines = lines("2026-12");
    assertEquals(List.of("{\"id\":\"a\"}", "{\"id\":\"b"), lines.subList(0, 2));
    assertEquals("id-1", JsonParser.parseString(lines.get(2)).getAsJsonObject().get("id").getAsString());
  }

  @Test
  void siElDiscoNoAndaNoFrenaElJuegoYAnotaDespues() throws Exception {
    // Donde tiene que ir la carpeta hay otra cosa: no se puede escribir.
    var blocked = dir.resolve("McPanel");
    Files.createFile(blocked);
    try (var file = new CheatFile(blocked, () -> now, () -> "id-" + ++ids, silent())) {
      assertTimeout(Duration.ofMillis(500), () -> {
        for (var i = 0; i < 20_000; i++) file.add("started", null, new JsonObject());
      });
      Files.delete(blocked);
    }
    var lines = Files.readAllLines(blocked.resolve("cheats-2026-12.jsonl"));
    assertEquals("id-1", JsonParser.parseString(lines.getFirst()).getAsJsonObject().get("id").getAsString());
    assertTrue(lines.size() >= 10_000, "guardó " + lines.size());
  }

  private static Logger silent() {
    var logger = Logger.getAnonymousLogger();
    logger.setUseParentHandlers(false);
    return logger;
  }
}

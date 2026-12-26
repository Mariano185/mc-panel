package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Lo que se anota: una línea JSON por hecho, en un archivo por mes. Solo se agrega al final. El agente del panel lo lee, así que
 * el formato no puede cambiar para lo que ya se sabe leer: ver {@code plugin/example}.
 *
 * <p>Escribe en un hilo aparte: anotar algo nunca espera al disco.
 */
final class CheatFile implements AutoCloseable {
  private static final DateTimeFormatter MONTH = DateTimeFormatter.ofPattern("yyyy-MM").withZone(ZoneOffset.UTC);
  /** Si el disco no anda, cuántas se guardan para después. */
  private static final int MAX_WAITING = 10_000;

  private static final long RETRY_MS = 1_000;
  private static final long CLOSE_TIMEOUT_MS = 5_000;

  private record Line(Path file, String text) {}

  private final Path dir;
  private final Supplier<Instant> clock;
  private final Supplier<String> newId;
  private final Logger logger;
  private final BlockingQueue<Line> waiting = new LinkedBlockingQueue<>(MAX_WAITING);
  private final Thread writer = Thread.ofPlatform().name("mc-panel-writer").daemon().unstarted(this::writeAll);
  private volatile boolean closing;
  /** Si la última no entró, para avisarlo una sola vez. */
  private boolean full;

  CheatFile(Path dir, Supplier<Instant> clock, Supplier<String> newId, Logger logger) {
    this.dir = dir;
    this.clock = clock;
    this.newId = newId;
    this.logger = logger;
    writer.start();
  }

  /** Anota algo que acaba de pasar. {@code player} es null si no lo hizo nadie en particular. */
  void add(String type, String player, JsonObject detail) {
    var now = clock.get();
    var line = new JsonObject();
    line.addProperty("id", newId.get());
    line.addProperty("at", now.toEpochMilli());
    line.addProperty("type", type);
    if (player != null) line.addProperty("player", player);
    line.add("detail", detail);
    var kept = waiting.offer(new Line(dir.resolve("cheats-" + MONTH.format(now) + ".jsonl"), line.toString()));
    if (!kept && !full) logger.warning("El disco no anda y ya hay demasiado esperando: se pierde lo que sigue.");
    full = !kept;
  }

  private void writeAll() {
    try {
      while (!closing || !waiting.isEmpty()) {
        var line = waiting.poll(100, TimeUnit.MILLISECONDS);
        if (line != null) insist(line);
      }
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
    }
  }

  /** Si el disco no anda, prueba hasta que ande: mientras tanto, las demás esperan en orden. */
  private void insist(Line line) throws InterruptedException {
    for (var attempt = 1; ; attempt++) {
      try {
        write(line);
        return;
      } catch (IOException | RuntimeException error) {
        if (attempt == 1) logger.log(Level.SEVERE, "No se pudo anotar. Se sigue probando.", error);
        Thread.sleep(RETRY_MS);
      }
    }
  }

  private void write(Line line) throws IOException {
    Files.createDirectories(dir);
    // Si el server se cortó a mitad de una línea, la que sigue empieza en su propio renglón.
    var text = (endsHalfway(line.file()) ? "\n" : "") + line.text() + "\n";
    Files.writeString(line.file(), text, StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
  }

  private static boolean endsHalfway(Path path) throws IOException {
    if (Files.notExists(path) || Files.size(path) == 0) return false;
    try (var file = new RandomAccessFile(path.toFile(), "r")) {
      file.seek(file.length() - 1);
      return file.read() != '\n';
    }
  }

  /** Termina de escribir lo que falta. */
  @Override
  public void close() {
    closing = true;
    try {
      writer.join(CLOSE_TIMEOUT_MS);
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
    }
  }
}

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.Properties;

/** Un server de mentira, para probar el contenedor de verdad: escribe el registro y contesta la consulta de estado como el verdadero. */
public class FakeServer {
  static PrintStream log;
  static volatile String lastAddress;

  public static void main(String[] args) throws Exception {
    Files.createDirectories(Path.of("logs"));
    // Como Paper: cada arranque empieza un registro nuevo y guarda el anterior.
    if (Files.exists(Path.of("logs/latest.log"))) Files.move(Path.of("logs/latest.log"), Path.of("logs/anterior.log"), StandardCopyOption.REPLACE_EXISTING);
    log = new PrintStream(new FileOutputStream("logs/latest.log"), true, StandardCharsets.UTF_8);
    // No arranca mientras esté este archivo.
    if (Files.exists(Path.of("no-arranca"))) System.exit(1);
    var properties = new Properties();
    try (var file = Files.newBufferedReader(Path.of("server.properties"))) {
      properties.load(file);
    }
    var listener = new ServerSocket(Integer.parseInt(properties.getProperty("server-port")));
    Thread.ofPlatform().daemon().start(() -> answerStatus(listener));
    // Como Paper: cuando le piden que cierre, guarda y termina.
    Runtime.getRuntime().addShutdownHook(new Thread(() -> {
      say("Stopping server");
      sleep(3000);
      say("Listo, guardado");
    }));
    if (Files.exists(Path.of("mirar.txt"))) for (var path : Files.readAllLines(Path.of("mirar.txt"))) say((Files.isReadable(Path.of(path)) ? "puede leer " : "no puede leer ") + path);
    for (var line : Files.readAllLines(Path.of("/proc/self/status"))) if (line.matches("(CapEff|CapBnd|NoNewPrivs):.*")) say(line.replaceAll("\\s+", " "));
    say("Done (1.000s)! For help, type \"help\"");
    Thread.ofPlatform().daemon().start(FakeServer::readCommands);
    // Se cae si aparece este archivo.
    while (!Files.deleteIfExists(Path.of("caerse"))) sleep(100);
    Runtime.getRuntime().halt(1);
  }

  /** Anota cada comando tal cual le llegó. */
  static void readCommands() {
    try (var in = new BufferedReader(new InputStreamReader(System.in, System.getProperty("stdin.encoding")))) {
      for (var line = in.readLine(); line != null; line = in.readLine()) {
        say("Comando: <" + line + ">");
        // Entra alguien desde la IP del último que se conectó, como la ve el server.
        if (line.equals("entra MateAmargo")) {
          say("MateAmargo[/" + lastAddress + ":53214] logged in with entity id 1 at ([world]0.0, 64.0, 0.0)");
          say("MateAmargo joined the game");
        }
        if (line.equals("stop")) {
          say("[ElZorro: Stopping the server]");
          System.exit(0);
        }
      }
      say("Se cerró la consola");
    } catch (IOException error) {
      say("Se rompió la consola: " + error);
    }
  }

  static synchronized void say(String text) {
    log.println("[" + LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")) + "] [Server thread/INFO]: " + text);
  }

  static void sleep(long ms) {
    try {
      Thread.sleep(ms);
    } catch (InterruptedException error) {
      throw new RuntimeException(error);
    }
  }

  /** Contesta a cualquiera que se conecte, sin mirar qué pide. */
  static void answerStatus(ServerSocket listener) {
    while (true) {
      try (var socket = listener.accept()) {
        lastAddress = socket.getInetAddress().getHostAddress();
        socket.getInputStream().read(new byte[512]);
        var text = "{\"version\":{\"name\":\"De mentira\",\"protocol\":0},\"players\":{\"max\":20,\"online\":0}}".getBytes(StandardCharsets.UTF_8);
        // Los largos entran en un byte: el texto tiene menos de 126.
        var out = new ByteArrayOutputStream();
        out.write(text.length + 2);
        out.write(0);
        out.write(text.length);
        out.write(text);
        socket.getOutputStream().write(out.toByteArray());
      } catch (IOException error) {
        // El que preguntó se fue.
      }
    }
  }
}

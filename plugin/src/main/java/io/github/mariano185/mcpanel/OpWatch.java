package io.github.mariano185.mcpanel;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.reflect.TypeToken;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.logging.Level;
import java.util.logging.Logger;
import org.bukkit.OfflinePlayer;
import org.bukkit.command.ConsoleCommandSender;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.server.RemoteServerCommandEvent;
import org.bukkit.event.server.ServerCommandEvent;

/**
 * Quién recibe o pierde op. Mira quiénes lo tienen, así que se entera aunque no lo hayan dado con el comando, o con el server
 * apagado. El comando solo sirve para saber quién fue.
 */
final class OpWatch implements Listener {
  /** Cuánto se recuerda un comando, por si el cambio tarda en verse. */
  private static final int MEMORY_SECONDS = 2;

  /** {@code by} es null si salió de la consola. */
  private record Order(boolean gives, String target, String by, int until) {
    private boolean explains(boolean gives, String name) {
      return this.gives == gives && (target.equalsIgnoreCase(name) || target.startsWith("@"));
    }
  }

  private final CheatLog log;
  private final CommandAccess access;
  private final Supplier<? extends Iterable<OfflinePlayer>> operators;
  /** Los que tenían op la última vez que se miró. */
  private final Path file;
  private final Logger logger;
  /** null si nunca se miró: los que ya estaban no son una novedad. */
  private Map<UUID, String> known;
  private final List<Order> orders = new ArrayList<>();
  private int seconds;

  OpWatch(CheatLog log, CommandAccess access, Supplier<? extends Iterable<OfflinePlayer>> operators, Path file, Logger logger) {
    this.log = log;
    this.access = access;
    this.operators = operators;
    this.file = file;
    this.logger = logger;
    this.known = read();
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onCommand(PlayerCommandPreprocessEvent event) {
    var typed = access.read(event.getMessage());
    if (access.canUse(event.getPlayer(), typed)) remember(typed, event.getPlayer().getName());
  }

  /** Los bloques de comandos no cuentan: no se sabe de quién son. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onConsole(ServerCommandEvent event) {
    if (event.getSender() instanceof ConsoleCommandSender) remember(access.read(event.getCommand()), null);
  }

  /** Lo que llega por RCON también es la consola, pero el juego lo avisa aparte. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onRemote(RemoteServerCommandEvent event) {
    remember(access.read(event.getCommand()), null);
  }

  private void remember(TypedCommand typed, String by) {
    if (!typed.name().equals("op") && !typed.name().equals("deop")) return;
    // Lo que ya cambió fue por un comando de antes, no por este.
    look();
    orders.add(new Order(typed.name().equals("op"), typed.args(), by, seconds + MEMORY_SECONDS));
  }

  /** Hay que llamarlo una vez por segundo. */
  void everySecond() {
    look();
    seconds++;
    orders.removeIf(order -> order.until() < seconds);
  }

  /** Mira quiénes tienen op y cuenta lo que cambió. */
  void look() {
    var now = new TreeMap<UUID, String>();
    for (var operator : operators.get()) if (operator.getName() != null) now.put(operator.getUniqueId(), operator.getName());
    if (!now.equals(known)) {
      if (known != null) {
        now.forEach((id, name) -> { if (!known.containsKey(id)) tell(true, name); });
        known.forEach((id, name) -> { if (!now.containsKey(id)) tell(false, name); });
      }
      known = now;
      write();
    }
  }

  private void tell(boolean gives, String name) {
    var order = orders.reversed().stream().filter(candidate -> candidate.explains(gives, name)).findFirst().orElse(null);
    var detail = new JsonObject();
    detail.addProperty("given", gives);
    if (order == null) {
      log.note("op", name, detail);
      log.announce(name + (gives ? " quedó como op" : " dejó de ser op"));
    } else if (order.by() == null) {
      detail.addProperty("console", true);
      log.note("op", name, detail);
      log.announce(name + (gives ? " recibió op desde la consola" : " perdió el op desde la consola"));
    } else {
      detail.addProperty("to", name);
      log.note("op", order.by(), detail);
      var self = order.by().equals(name);
      log.announce(order.by() + (self ? (gives ? " se dio op" : " se sacó el op") : (gives ? " le dio op a " : " le sacó el op a ") + name));
    }
  }

  private Map<UUID, String> read() {
    try {
      return Files.exists(file) ? new Gson().fromJson(Files.readString(file), new TypeToken<Map<UUID, String>>() {}.getType()) : null;
    } catch (IOException | JsonParseException error) {
      logger.log(Level.WARNING, "No se pudo leer quiénes tenían op.", error);
      return null;
    }
  }

  private void write() {
    try {
      Files.createDirectories(file.getParent());
      // Se escribe aparte y se cambia de una: si se corta en el medio, queda el de antes.
      var next = file.resolveSibling(file.getFileName() + ".new");
      Files.writeString(next, new Gson().toJson(known));
      Files.move(next, file, StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException error) {
      logger.log(Level.WARNING, "No se pudo guardar quiénes tienen op.", error);
    }
  }
}

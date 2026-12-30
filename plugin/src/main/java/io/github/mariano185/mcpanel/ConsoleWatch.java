package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Set;
import java.util.function.Supplier;
import org.bukkit.command.ConsoleCommandSender;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.server.RemoteServerCommandEvent;
import org.bukkit.event.server.ServerCommandEvent;

/**
 * Lo que se escribe en la consola o se manda por RCON. Los bloques de comandos no cuentan: pueden repetirse 20 veces por segundo,
 * y para poner uno hacen falta op y creativo, que ya se anotan.
 */
final class ConsoleWatch implements Listener {
  /** Pueden no cambiar nada, como darle op a quien ya tiene, y entonces no dejan ninguna trampa anotada. */
  private static final Set<String> MAY_CHANGE_NOTHING = Set.of("op", "deop", "gamemode");

  private final CheatLog log;
  private final CommandAccess access;
  private final CommandWatch commands;
  private final OpWatch ops;
  private final ModeWatch modes;
  private final Supplier<String> newOrder;

  ConsoleWatch(CheatLog log, CommandAccess access, CommandWatch commands, OpWatch ops, ModeWatch modes, Supplier<String> newOrder) {
    this.log = log;
    this.access = access;
    this.commands = commands;
    this.ops = ops;
    this.modes = modes;
    this.newOrder = newOrder;
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onConsole(ServerCommandEvent event) {
    if (event.getSender() instanceof ConsoleCommandSender) read(event.getCommand(), newOrder.get());
  }

  /** Lo que llega por RCON también es la consola, pero el juego lo avisa aparte. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onRemote(RemoteServerCommandEvent event) {
    read(event.getCommand(), null);
  }

  private void read(String text, String order) {
    var typed = access.read(text);
    if (!access.exists(typed)) return;
    var used = new ConsoleCommand(typed, withoutSlash(text), order);
    if (order != null && MAY_CHANGE_NOTHING.contains(typed.name())) noteArrival(used);
    commands.onConsole(used);
    ops.onConsole(used);
    modes.onConsole(used);
  }

  /** Así el panel sabe que ya se hizo: si no, cuando otra cuenta mande lo mismo, no sabría de cuál de las dos es. */
  private void noteArrival(ConsoleCommand used) {
    var detail = new JsonObject();
    used.explain(detail);
    log.note("console", null, detail);
  }

  private static String withoutSlash(String text) {
    var typed = text.strip();
    return typed.startsWith("/") ? typed.substring(1) : typed;
  }
}

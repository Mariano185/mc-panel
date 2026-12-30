package io.github.mariano185.mcpanel;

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
  private final CommandAccess access;
  private final CommandWatch commands;
  private final OpWatch ops;
  private final ModeWatch modes;
  private final Supplier<String> newOrder;

  ConsoleWatch(CommandAccess access, CommandWatch commands, OpWatch ops, ModeWatch modes, Supplier<String> newOrder) {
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
    commands.onConsole(used);
    ops.onConsole(used);
    modes.onConsole(used);
  }

  private static String withoutSlash(String text) {
    var typed = text.strip();
    return typed.startsWith("/") ? typed.substring(1) : typed;
  }
}

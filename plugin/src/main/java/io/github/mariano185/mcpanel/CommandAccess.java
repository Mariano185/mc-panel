package io.github.mariano185.mcpanel;

import java.util.Locale;
import java.util.function.Function;
import org.bukkit.command.Command;
import org.bukkit.command.PluginIdentifiableCommand;
import org.bukkit.entity.Player;

/** Si un jugador puede usar un comando: el que no puede no hizo nada. */
final class CommandAccess {
  private final Function<String, Command> commands;

  CommandAccess(Function<String, Command> commands) {
    this.commands = commands;
  }

  boolean canUse(Player player, TypedCommand typed) {
    return typed.labels().stream().allMatch(label -> canUse(player, label));
  }

  private boolean canUse(Player player, String label) {
    var command = commands.apply(label);
    if (command == null) return false;
    // Algunos plugins no declaran el permiso y lo miran ellos. Lo común es que se llame como el plugin y el comando.
    if (command.getPermission() == null && command instanceof PluginIdentifiableCommand of) {
      var plugin = of.getPlugin().getName().toLowerCase(Locale.ROOT);
      return player.hasPermission(plugin + "." + command.getName()) || player.hasPermission(plugin + ".command." + command.getName());
    }
    return command.testPermissionSilent(player);
  }
}

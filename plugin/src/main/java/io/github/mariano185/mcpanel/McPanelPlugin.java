package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.time.Instant;
import java.util.UUID;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;

/** Anota quién hace trampa y lo avisa en el chat. No tiene comandos ni configuración, y nadie queda exceptuado. */
public final class McPanelPlugin extends JavaPlugin {
  private static final long TICKS_PER_SECOND = 20;

  private CheatFile file;
  private TakeWatch takes;
  private BuildWatch builds;
  private OpWatch ops;

  @Override
  public void onEnable() {
    file = new CheatFile(getDataPath(), Instant::now, McPanelPlugin::newId, getLogger());
    // Así el panel se da cuenta si el server arrancó sin el plugin.
    file.add("started", null, new JsonObject());
    var log = new CheatLog(file::add, getServer()::broadcast);
    takes = new TakeWatch(log);
    builds = new BuildWatch(log);
    var events = getServer().getPluginManager();
    events.registerEvents(takes, this);
    events.registerEvents(builds, this);
    var access = new CommandAccess(getServer().getCommandMap()::getCommand);
    ops = new OpWatch(log, access, getServer()::getOperators, getDataPath().resolve("ops.json"), getLogger());
    events.registerEvents(ops, this);
    var commands = new CommandWatch(log, access);
    events.registerEvents(commands, this);
    var modes = new ModeWatch(log, this::finish, getServer()::getCurrentTick);
    events.registerEvents(modes, this);
    events.registerEvents(new ConsoleWatch(log, access, commands, ops, modes, McPanelPlugin::newId), this);
    getServer().getScheduler().runTaskTimer(this, this::everySecond, TICKS_PER_SECOND, TICKS_PER_SECOND);
  }

  private static String newId() {
    return UUID.randomUUID().toString();
  }

  private void everySecond() {
    takes.everySecond();
    ops.everySecond();
  }

  /** Anota lo que hizo uno en creativo y todavía no se dijo. */
  private void finish(Player player) {
    takes.finish(player);
    builds.finish(player);
  }

  @Override
  public void onDisable() {
    if (takes != null) takes.finishAll();
    if (builds != null) builds.finishAll();
    if (ops != null) ops.look();
    if (file != null) file.close();
  }
}

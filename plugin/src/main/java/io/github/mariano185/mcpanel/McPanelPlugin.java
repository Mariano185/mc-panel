package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.time.Instant;
import java.util.UUID;
import org.bukkit.plugin.java.JavaPlugin;

/** Anota quién hace trampa y lo avisa en el chat. No tiene comandos ni configuración, y nadie queda exceptuado. */
public final class McPanelPlugin extends JavaPlugin {
  private static final long TICKS_PER_SECOND = 20;

  private CheatFile file;
  private TakeWatch takes;

  @Override
  public void onEnable() {
    file = new CheatFile(getDataPath(), Instant::now, () -> UUID.randomUUID().toString(), getLogger());
    // Así el panel se da cuenta si el server arrancó sin el plugin.
    file.add("started", null, new JsonObject());
    var log = new CheatLog(file::add, getServer()::broadcast);
    takes = new TakeWatch(log);
    var events = getServer().getPluginManager();
    events.registerEvents(takes, this);
    events.registerEvents(new ModeWatch(log, takes::finish), this);
    getServer().getScheduler().runTaskTimer(this, takes::everySecond, TICKS_PER_SECOND, TICKS_PER_SECOND);
  }

  @Override
  public void onDisable() {
    if (takes != null) takes.finishAll();
    if (file != null) file.close();
  }
}

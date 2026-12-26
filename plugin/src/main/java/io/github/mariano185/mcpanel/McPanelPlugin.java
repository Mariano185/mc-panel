package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.time.Instant;
import java.util.UUID;
import org.bukkit.plugin.java.JavaPlugin;

/** Anota quién hace trampa y lo avisa en el chat. No tiene comandos ni configuración, y nadie queda exceptuado. */
public final class McPanelPlugin extends JavaPlugin {
  private CheatFile file;

  @Override
  public void onEnable() {
    file = new CheatFile(getDataPath(), Instant::now, () -> UUID.randomUUID().toString(), getLogger());
    // Así el panel se da cuenta si el server arrancó sin el plugin.
    file.add("started", null, new JsonObject());
    getServer().getPluginManager().registerEvents(new ModeWatch(new CheatLog(file::add, getServer()::broadcast)), this);
  }

  @Override
  public void onDisable() {
    if (file != null) file.close();
  }
}

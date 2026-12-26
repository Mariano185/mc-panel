package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.bukkit.block.data.BlockData;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.player.PlayerQuitEvent;

/**
 * Cuántos bloques puso y rompió cada uno en creativo, por tipo y sin decir dónde. Se anota una sola vez, cuando deja el creativo o
 * sale: así construir mucho no llena el historial. No va al chat.
 */
final class BuildWatch implements Listener {
  private static final class Work {
    private final Player player;
    private final Tally placed = new Tally();
    private final Tally broken = new Tally();

    private Work(Player player) {
      this.player = player;
    }
  }

  private final CheatLog log;
  private final Map<UUID, Work> works = new HashMap<>();

  BuildWatch(CheatLog log) {
    this.log = log;
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onPlace(BlockPlaceEvent event) {
    var item = itemOf(event.getBlockPlaced().getBlockData());
    // Arar la tierra o prender fuego también avisa como si pusiera un bloque.
    if (isCreative(event.getPlayer()) && item == event.getItemInHand().getType()) workOf(event.getPlayer()).placed.add(item, 1);
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onBreak(BlockBreakEvent event) {
    if (isCreative(event.getPlayer())) workOf(event.getPlayer()).broken.add(itemOf(event.getBlock().getBlockData()), 1);
  }

  @EventHandler(priority = EventPriority.MONITOR)
  void onQuit(PlayerQuitEvent event) {
    finish(event.getPlayer());
  }

  /** Anota lo que hizo uno hasta ahora. */
  void finish(Player player) {
    var work = works.remove(player.getUniqueId());
    if (work == null) return;
    var detail = new JsonObject();
    detail.add("placed", Tally.toJson(work.placed.take()));
    detail.add("broken", Tally.toJson(work.broken.take()));
    log.note("blocks", player.getName(), detail);
  }

  void finishAll() {
    for (var work : List.copyOf(works.values())) finish(work.player);
  }

  private Work workOf(Player player) {
    return works.computeIfAbsent(player.getUniqueId(), _ -> new Work(player));
  }

  private static boolean isCreative(Player player) {
    return player.getGameMode() == GameMode.CREATIVE;
  }

  /** Una antorcha en la pared es otro bloque, pero para el jugador es una antorcha. */
  private static Material itemOf(BlockData block) {
    var item = block.getPlacementMaterial();
    return item == Material.AIR ? block.getMaterial() : item;
  }
}

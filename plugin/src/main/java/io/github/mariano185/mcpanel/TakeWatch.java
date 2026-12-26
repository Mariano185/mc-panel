package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import io.papermc.paper.event.player.PlayerPickItemEvent;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.bukkit.GameMode;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCloseEvent;
import org.bukkit.event.inventory.InventoryCreativeEvent;
import org.bukkit.event.inventory.InventoryType.SlotType;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.inventory.ItemStack;

/**
 * Qué saca cada uno del creativo. El juego del jugador solo dice cómo quedó cada lugar del inventario, y mover algo se parece a
 * sacarlo: por eso se cuenta cuánto creció el total, y se espera un rato sin cambios antes de decirlo.
 */
final class TakeWatch implements Listener {
  static final int QUIET_SECONDS = 3;

  private static final class Haul {
    private final Player player;
    /** Lo que ya agarró pero todavía no apoyó resta. */
    private final Tally grown = new Tally();
    private int quietSeconds;

    private Haul(Player player) {
      this.player = player;
    }
  }

  private final CheatLog log;
  private final Map<UUID, Haul> hauls = new HashMap<>();

  TakeWatch(CheatLog log) {
    this.log = log;
  }

  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onClick(InventoryClickEvent event) {
    if (!(event.getWhoClicked() instanceof Player player)) return;
    if (event instanceof InventoryCreativeEvent) {
      // Afuera del inventario es que lo tiró: no estaba en ningún lugar.
      if (event.getSlotType() != SlotType.OUTSIDE) add(player, event.getCurrentItem(), -1);
      add(player, event.getCursor(), 1);
    } else if (event.getAction() == InventoryAction.CLONE_STACK) {
      // Copia una pila entera de lo que hay en un cofre.
      var copied = event.getCurrentItem();
      if (copied != null) haulOf(player).grown.add(copied.getType(), copied.getMaxStackSize());
    }
  }

  /** Copiar con el clic del medio algo que está mirando y que no tenía. */
  @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
  void onPick(PlayerPickItemEvent event) {
    if (event.getPlayer().getGameMode() == GameMode.CREATIVE && event.getSourceSlot() < 0) add(event.getPlayer(), event.getItem(), 1);
  }

  /** Lo que tenía en la mano y no apoyó ya no vuelve. */
  @EventHandler(priority = EventPriority.MONITOR)
  void onClose(InventoryCloseEvent event) {
    var haul = hauls.get(event.getPlayer().getUniqueId());
    if (haul != null) haul.grown.forgiveDebts();
  }

  @EventHandler(priority = EventPriority.MONITOR)
  void onQuit(PlayerQuitEvent event) {
    finish(event.getPlayer());
  }

  /** Hay que llamarlo una vez por segundo. */
  void everySecond() {
    for (var haul : hauls.values()) if (++haul.quietSeconds == QUIET_SECONDS) tell(haul);
  }

  /** Dice lo que falte de uno, sin esperar. */
  void finish(Player player) {
    var haul = hauls.remove(player.getUniqueId());
    if (haul != null) tell(haul);
  }

  void finishAll() {
    for (var haul : List.copyOf(hauls.values())) finish(haul.player);
  }

  private Haul haulOf(Player player) {
    var haul = hauls.computeIfAbsent(player.getUniqueId(), _ -> new Haul(player));
    haul.quietSeconds = 0;
    return haul;
  }

  private void add(Player player, ItemStack item, int sign) {
    if (item != null) haulOf(player).grown.add(item.getType(), sign * item.getAmount());
  }

  private void tell(Haul haul) {
    var items = haul.grown.take();
    if (items.isEmpty()) return;
    var detail = new JsonObject();
    detail.add("items", Tally.toJson(items));
    log.note("take", haul.player.getName(), detail);
    log.announce(haul.player.getName() + " sacó " + ItemNames.list(items) + " del creativo");
  }
}

package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.withSettings;

import io.papermc.paper.event.player.PlayerPickBlockEvent;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.logging.Logger;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.plain.PlainTextComponentSerializer;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.bukkit.NamespacedKey;
import org.bukkit.OfflinePlayer;
import org.bukkit.Statistic;
import org.bukkit.block.Block;
import org.bukkit.block.BlockState;
import org.bukkit.block.data.BlockData;
import org.bukkit.command.BlockCommandSender;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.command.ConsoleCommandSender;
import org.bukkit.command.PluginIdentifiableCommand;
import org.bukkit.command.RemoteConsoleCommandSender;
import org.bukkit.entity.Player;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.inventory.ClickType;
import org.bukkit.event.inventory.InventoryAction;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryCreativeEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.inventory.InventoryType.SlotType;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.player.PlayerGameModeChangeEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.event.server.RemoteServerCommandEvent;
import org.bukkit.event.server.ServerCommandEvent;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.inventory.InventoryView;
import org.bukkit.inventory.ItemStack;
import org.bukkit.persistence.PersistentDataContainer;
import org.bukkit.plugin.Plugin;
import org.mockito.Mockito;

/** Un juego de mentira: le cuenta al plugin lo que pasa, y junta lo que dice en el chat y lo que anota. */
final class FakeGame {
  private static final int TICKS_PER_SECOND = 20;

  private final List<String> chat = new ArrayList<>();
  private final List<String> notes = new ArrayList<>();
  private final CheatLog log;
  private TakeWatch takes;
  private BuildWatch builds;
  private ModeWatch modes;
  private CommandWatch commands;
  private OpWatch ops;
  private ConsoleWatch console;
  private int consoleOrders;
  private int tick;
  /** Los que tienen op ahora. */
  private final List<OfflinePlayer> operators = new ArrayList<>();
  private final Path opsFile = temporaryFolder().resolve("ops.json");
  /** Los comandos que hay, por cómo se escriben. */
  private final Map<String, Command> known = new HashMap<>();

  FakeGame() {
    log = new CheatLog((type, player, detail) -> notes.add(type + " " + player + " " + detail), this::hear);
    restart();
  }

  /** Lo que se anota va a otro lado, como el archivo de verdad. */
  FakeGame(CheatLog.Notes file) {
    log = new CheatLog(file, this::hear);
    restart();
  }

  private static Path temporaryFolder() {
    try {
      return Files.createTempDirectory("mc-panel-");
    } catch (IOException error) {
      throw new UncheckedIOException(error);
    }
  }

  private void hear(Component message) {
    chat.add(PlainTextComponentSerializer.plainText().serialize(message));
  }

  FakePlayer join(String name, GameMode mode) {
    var player = new FakePlayer(name, mode);
    player.joinAgain();
    return player;
  }

  /** Como al reiniciar el server: el plugin arranca de cero. */
  void restart() {
    takes = new TakeWatch(log);
    builds = new BuildWatch(log);
    var access = new CommandAccess(known::get);
    commands = new CommandWatch(log, access);
    ops = new OpWatch(log, access, () -> operators, opsFile, Logger.getAnonymousLogger());
    modes = new ModeWatch(log, player -> {
      takes.finish(player);
      builds.finish(player);
    }, () -> tick);
    console = new ConsoleWatch(log, access, commands, ops, modes, () -> order(++consoleOrders));
  }

  /** Suma los comandos del juego, que se pueden escribir también con {@code minecraft:} adelante. */
  void addCommands(String... names) {
    for (var name : names) addCommand("minecraft", name, mock(Command.class), "minecraft.command." + name);
  }

  /** Suma un comando de un plugin que no declara el permiso: lo mira él cuando lo usan. */
  void addPluginCommand(String plugin, String name) {
    var command = mock(Command.class, withSettings().extraInterfaces(PluginIdentifiableCommand.class));
    var owner = mock(Plugin.class);
    when(owner.getName()).thenReturn(plugin);
    when(((PluginIdentifiableCommand) command).getPlugin()).thenReturn(owner);
    addCommand(plugin.toLowerCase(Locale.ROOT), name, command, null);
  }

  private void addCommand(String from, String name, Command command, String permission) {
    when(command.getName()).thenReturn(name);
    when(command.getPermission()).thenReturn(permission);
    when(command.testPermissionSilent(any())).thenAnswer(call -> permission == null || call.<Player>getArgument(0).hasPermission(permission));
    known.put(name, command);
    known.put(from + ":" + name, command);
  }

  /** Le da op, sin decir cómo. */
  void op(String name) {
    var player = mock(OfflinePlayer.class);
    when(player.getName()).thenReturn(name);
    when(player.getUniqueId()).thenReturn(UUID.nameUUIDFromBytes(name.getBytes(StandardCharsets.UTF_8)));
    operators.add(player);
  }

  void deop(String name) {
    operators.removeIf(player -> name.equals(player.getName()));
  }

  void typeInConsole(String command) {
    console.onConsole(commandFrom(ServerCommandEvent.class, mock(ConsoleCommandSender.class), command));
  }

  void sendByRcon(String command) {
    console.onRemote(commandFrom(RemoteServerCommandEvent.class, mock(RemoteConsoleCommandSender.class), command));
  }

  void runInCommandBlock(String command) {
    console.onConsole(commandFrom(ServerCommandEvent.class, mock(BlockCommandSender.class), command));
  }

  /** Lo que se anota apenas llega uno que puede no cambiar nada. */
  static String arrival(int number, String typed) {
    return "console null {\"console\":true,\"typed\":\"" + typed + "\",\"order\":\"" + order(number) + "\"}";
  }

  /** El número que lleva cada comando de la consola, por orden. */
  static String order(int number) {
    return new UUID(0x4000L, 0x9000000000000000L + number).toString();
  }

  /** De mentira porque los verdaderos solo se pueden crear con un server prendido. */
  private static <T extends ServerCommandEvent> T commandFrom(Class<T> type, CommandSender sender, String command) {
    var event = mock(type);
    when(event.getSender()).thenReturn(sender);
    when(event.getCommand()).thenReturn(command);
    return event;
  }

  void after(int seconds) {
    for (var i = 0; i < seconds; i++) {
      takes.everySecond();
      ops.everySecond();
      tick += TICKS_PER_SECOND;
    }
  }

  /** Se apaga con los jugadores adentro. */
  void stop() {
    takes.finishAll();
    builds.finishAll();
    ops.look();
  }

  private static ItemStack stack(Material type, int amount) {
    var stack = mock(ItemStack.class);
    when(stack.getType()).thenReturn(type);
    when(stack.getAmount()).thenReturn(amount);
    when(stack.getMaxStackSize()).thenReturn(64);
    when(stack.clone()).thenReturn(stack);
    return stack;
  }

  /** Lo que venga después es lo que importa. */
  void forget() {
    chat.clear();
    notes.clear();
  }

  /** Acá, una antorcha en la pared es el único que se llama distinto que su ítem. */
  private static Block block(Material type) {
    var block = mock(Block.class);
    var data = mock(BlockData.class);
    when(block.getBlockData()).thenReturn(data);
    when(data.getMaterial()).thenReturn(type);
    when(data.getPlacementMaterial()).thenReturn(type == Material.WALL_TORCH ? Material.TORCH : type);
    return block;
  }

  void expectChat(String... expected) {
    assertEquals(List.of(expected), chat);
  }

  void expectNotes(String... expected) {
    assertEquals(List.of(expected), notes);
  }

  final class FakePlayer {
    private final Player player = mock(Player.class);
    private GameMode mode;
    private int ticksPlayed = 1234;
    /** Lo que tiene en cada lugar del inventario. */
    private final Map<Integer, ItemStack> slots = new HashMap<>();
    private final InventoryView view = mock(InventoryView.class);

    private FakePlayer(String name, GameMode mode) {
      this.mode = mode;
      var data = savedData();
      when(player.getName()).thenReturn(name);
      when(player.getUniqueId()).thenReturn(UUID.randomUUID());
      when(view.getPlayer()).thenReturn(player);
      when(view.getItem(anyInt())).thenAnswer(call -> slots.get(call.<Integer>getArgument(0)));
      when(player.getGameMode()).thenAnswer(_ -> this.mode);
      when(player.getStatistic(Statistic.PLAY_ONE_MINUTE)).thenAnswer(_ -> ticksPlayed);
      when(player.getPersistentDataContainer()).thenReturn(data);
    }

    void allow(String... permissions) {
      for (var permission : permissions) when(player.hasPermission(permission)).thenReturn(true);
    }

    /** Escribe un comando en el chat, con la barra. */
    void type(String command) {
      var event = new PlayerCommandPreprocessEvent(player, command, Set.of());
      commands.onCommand(event);
      ops.onCommand(event);
      modes.onCommand(event);
    }

    void joinAgain() {
      modes.onJoin(new PlayerJoinEvent(player, Component.empty()));
    }

    /** Con {@code force-gamemode}, el juego le cambia el modo mientras lo carga: cuando avisa, ya lo tiene cambiado. */
    void joinAgainForcedTo(GameMode forced) {
      mode = forced;
      modes.onChange(new PlayerGameModeChangeEvent(player, forced, PlayerGameModeChangeEvent.Cause.DEFAULT_GAMEMODE, null));
      joinAgain();
    }

    /** Como en el juego: primero avisa y después cambia. */
    void changeMode(GameMode next) {
      modes.onChange(new PlayerGameModeChangeEvent(player, next, PlayerGameModeChangeEvent.Cause.COMMAND, null));
      mode = next;
    }

    /** Deja algo en un lugar del inventario con la pantalla del creativo abierta: es lo único que cuenta el juego del jugador. */
    void put(int slot, Material type, int amount) {
      var next = stack(type, amount);
      takes.onClick(new InventoryCreativeEvent(view, SlotType.CONTAINER, slot, next));
      slots.put(slot, next);
    }

    void empty(int slot) {
      put(slot, Material.AIR, 0);
    }

    /** Tira algo que llevaba con el mouse afuera de la pantalla. */
    void throwAway(Material type, int amount) {
      takes.onClick(new InventoryCreativeEvent(view, SlotType.OUTSIDE, InventoryView.OUTSIDE, stack(type, amount)));
    }

    /** Copia con el clic del medio lo que hay en un lugar de un cofre. */
    void copyFromChest(int slot, Material type) {
      slots.put(slot, stack(type, 1));
      takes.onClick(new InventoryClickEvent(view, SlotType.CONTAINER, slot, ClickType.MIDDLE, InventoryAction.CLONE_STACK));
    }

    /** Copia con el clic del medio el bloque que mira. {@code from} es dónde ya lo tenía, o -1. */
    void pick(Material type, int from) {
      takes.onPick(new PlayerPickBlockEvent(player, mock(Block.class), stack(type, 1), false, 0, from));
    }

    void place(Material type, int times) {
      for (var i = 0; i < times; i++) useOnBlock(type == Material.WALL_TORCH ? Material.TORCH : type, type);
    }

    /** Usa algo que deja un bloque distinto, como una azada. */
    void useOnBlock(Material tool, Material result) {
      builds.onPlace(new BlockPlaceEvent(block(result), mock(BlockState.class), mock(Block.class), stack(tool, 1), player, true, EquipmentSlot.HAND));
    }

    void dig(Material type, int times) {
      for (var i = 0; i < times; i++) builds.onBreak(new BlockBreakEvent(block(type), player));
    }

    /** Arrastra lo que lleva por varios lugares de un cofre. {@code amounts} es cuánto queda en cada uno. */
    void drag(Material type, int carried, int left, Map<Integer, Integer> amounts) {
      Map<Integer, ItemStack> next = new HashMap<>();
      amounts.forEach((slot, amount) -> next.put(slot, stack(type, amount)));
      takes.onDrag(new InventoryDragEvent(view, left == 0 ? null : stack(type, left), stack(type, carried), false, next));
      slots.putAll(next);
    }

    void quit() {
      var event = new PlayerQuitEvent(player, Component.empty(), PlayerQuitEvent.QuitReason.DISCONNECTED);
      takes.onQuit(event);
      builds.onQuit(event);
    }

    void play(int seconds) {
      ticksPlayed += seconds * TICKS_PER_SECOND;
    }
  }

  /** Lo que el juego guarda con cada jugador, aunque salga o se reinicie el server. */
  private static PersistentDataContainer savedData() {
    Map<NamespacedKey, Object> values = new HashMap<>();
    var data = mock(PersistentDataContainer.class);
    when(data.get(any(NamespacedKey.class), any())).thenAnswer(call -> values.get(call.<NamespacedKey>getArgument(0)));
    Mockito.doAnswer(call -> values.put(call.getArgument(0), call.getArgument(2))).when(data).set(any(NamespacedKey.class), any(), any());
    Mockito.doAnswer(call -> values.remove(call.<NamespacedKey>getArgument(0))).when(data).remove(any(NamespacedKey.class));
    return data;
  }
}

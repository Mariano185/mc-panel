package io.github.mariano185.mcpanel;

import java.util.Map;
import org.bukkit.GameMode;
import org.bukkit.Material;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class TakeWatchTest {
  private final FakeGame game = new FakeGame();
  private FakeGame.FakePlayer zorro;

  @BeforeEach
  void entraEnCreativo() {
    zorro = game.join("ElZorro", GameMode.CREATIVE);
    game.forget();
  }

  @Test
  void sacarVariasCosasSeguidasEsUnSoloMensaje() {
    zorro.put(36, Material.DIAMOND_BLOCK, 1);
    game.after(2);
    zorro.put(36, Material.DIAMOND_BLOCK, 10);
    game.after(2);
    zorro.put(37, Material.ELYTRA, 1);
    game.after(2);
    game.expectChat();
    game.after(1);
    game.expectChat("ElZorro sacó 10 bloques de diamante y 1 par de élitros del creativo");
    game.expectNotes("take ElZorro {\"items\":{\"diamond_block\":10,\"elytra\":1}}");
    game.after(60);
    zorro.put(38, Material.BEACON, 2);
    game.after(3);
    game.expectChat("ElZorro sacó 10 bloques de diamante y 1 par de élitros del creativo", "ElZorro sacó 2 faros del creativo");
  }

  @Test
  void moverPartirOTirarLoQueYaTeniaNoEsSacar() {
    zorro.put(36, Material.DIAMOND, 64);
    game.after(3);
    game.forget();

    // Lo lleva a otro lugar, y se toma su tiempo.
    zorro.empty(36);
    game.after(30);
    zorro.put(40, Material.DIAMOND, 64);
    game.after(10);
    // Lo parte.
    zorro.put(40, Material.DIAMOND, 32);
    zorro.put(41, Material.DIAMOND, 32);
    game.after(10);
    // Tira la mitad afuera.
    zorro.empty(41);
    zorro.throwAway(Material.DIAMOND, 32);
    game.after(10);
    game.expectNotes();
    game.expectChat();
  }

  @Test
  void cambiarDosCosasDeLugarNoEsSacar() {
    zorro.put(36, Material.DIAMOND, 5);
    zorro.put(37, Material.TNT, 64);
    game.after(3);
    game.forget();
    zorro.put(36, Material.TNT, 64);
    zorro.put(37, Material.DIAMOND, 5);
    game.after(3);
    game.expectNotes();
  }

  @Test
  void tirarAlgoDirectoDelCreativoTambienEsSacarlo() {
    zorro.throwAway(Material.TOTEM_OF_UNDYING, 1);
    game.after(3);
    game.expectChat("ElZorro sacó 1 tótem de la inmortalidad del creativo");
  }

  @Test
  void arrastrarConElClicDelMedioDejaUnaPilaEnCadaLugar() {
    zorro.drag(Material.DIAMOND_BLOCK, 1, 0, Map.of(0, 64, 1, 64, 2, 64));
    game.after(3);
    game.expectNotes("take ElZorro {\"items\":{\"diamond_block\":191}}");
  }

  @Test
  void arrastrarParaRepartirNoEsSacar() {
    zorro.put(0, Material.DIAMOND, 10);
    game.after(3);
    game.forget();
    zorro.drag(Material.DIAMOND, 21, 1, Map.of(0, 20, 1, 10));
    game.after(3);
    game.expectNotes();
  }

  @Test
  void copiarConElClicDelMedioTambienEsSacar() {
    zorro.copyFromChest(3, Material.EMERALD_BLOCK);
    zorro.pick(Material.DIAMOND_ORE, -1);
    // Este ya lo tenía: solo lo agarra.
    zorro.pick(Material.STONE, 12);
    game.after(3);
    game.expectNotes("take ElZorro {\"items\":{\"emerald_block\":64,\"diamond_ore\":1}}");
  }

  @Test
  void loJuntadoNoSePierdeSiVuelveSaleOSeApagaElServer() {
    zorro.put(36, Material.BEACON, 1);
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectChat("ElZorro sacó 1 faro del creativo", "ElZorro volvió a supervivencia");
    game.after(5);

    zorro.changeMode(GameMode.CREATIVE);
    game.forget();
    zorro.put(37, Material.BEACON, 2);
    zorro.quit();
    game.expectChat("ElZorro sacó 2 faros del creativo");

    var lunita = game.join("Lunita22", GameMode.CREATIVE);
    game.forget();
    lunita.put(36, Material.TRIDENT, 1);
    game.stop();
    game.expectChat("Lunita22 sacó 1 tridente del creativo");
  }

  @Test
  void siSonMuchasNombraLasQueMasSacoYLasDemasVanEnElArchivo() {
    zorro.put(36, Material.GUNPOWDER, 64);
    zorro.put(37, Material.DIAMOND, 32);
    zorro.put(38, Material.OAK_LOG, 16);
    zorro.put(39, Material.BEACON, 2);
    zorro.put(40, Material.LIGHT_BLUE_GLAZED_TERRACOTTA, 1);
    game.after(3);
    game.expectChat("ElZorro sacó 64 de pólvora, 32 diamantes, 16 troncos de roble y otras 2 cosas del creativo");
    game.expectNotes("take ElZorro {\"items\":{\"gunpowder\":64,\"diamond\":32,\"oak_log\":16,\"beacon\":2,\"light_blue_glazed_terracotta\":1}}");
    game.forget();
    zorro.put(41, Material.LIGHT_BLUE_GLAZED_TERRACOTTA, 3);
    game.after(3);
    game.expectChat("ElZorro sacó 3 light blue glazed terracotta del creativo");
  }
}

package io.github.mariano185.mcpanel;

import org.bukkit.GameMode;
import org.bukkit.Material;
import org.junit.jupiter.api.Test;

class BuildWatchTest {
  private final FakeGame game = new FakeGame();

  @Test
  void sumaLosBloquesPorTipoYLosAnotaUnaVezAlVolver() {
    var zorro = game.join("ElZorro", GameMode.CREATIVE);
    game.forget();
    zorro.place(Material.GLASS, 5000);
    zorro.place(Material.WALL_TORCH, 2);
    zorro.place(Material.TORCH, 1);
    zorro.useOnBlock(Material.DIAMOND_HOE, Material.FARMLAND);
    zorro.dig(Material.DIRT, 4);
    zorro.dig(Material.STONE, 30);
    game.after(3600);
    game.expectNotes();
    zorro.changeMode(GameMode.SURVIVAL);
    game.expectNotes(
        "blocks ElZorro {\"placed\":{\"glass\":5000,\"torch\":3},\"broken\":{\"stone\":30,\"dirt\":4}}",
        "mode ElZorro {\"mode\":\"survival\",\"from\":\"creative\",\"seconds\":0}");
    game.expectChat("ElZorro volvió a supervivencia");
  }

  @Test
  void loQueConstruyeEnSupervivenciaNoCuenta() {
    var zorro = game.join("ElZorro", GameMode.SURVIVAL);
    zorro.place(Material.GLASS, 3);
    zorro.dig(Material.STONE, 3);
    zorro.quit();
    game.expectNotes();
  }

  @Test
  void noSePierdeSiSaleOSeApagaElServer() {
    var zorro = game.join("ElZorro", GameMode.CREATIVE);
    var lunita = game.join("Lunita22", GameMode.CREATIVE);
    game.forget();
    zorro.place(Material.GLASS, 1);
    zorro.quit();
    lunita.dig(Material.STONE, 2);
    game.stop();
    game.expectNotes("blocks ElZorro {\"placed\":{\"glass\":1},\"broken\":{}}", "blocks Lunita22 {\"placed\":{},\"broken\":{\"stone\":2}}");
    game.expectChat();
  }
}

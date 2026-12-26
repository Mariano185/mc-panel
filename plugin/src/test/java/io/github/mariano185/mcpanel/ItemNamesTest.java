package io.github.mariano185.mcpanel;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ItemNamesTest {
  private static Map<String, Integer> items(Object... pairs) {
    var items = new LinkedHashMap<String, Integer>();
    for (var i = 0; i < pairs.length; i += 2) items.put((String) pairs[i], (Integer) pairs[i + 1]);
    return items;
  }

  @Test
  void losComunesSeDicenEnEspanol() {
    assertEquals("1 bloque de diamante", ItemNames.list(items("diamond_block", 1)));
    assertEquals("10 bloques de diamante y 64 de pólvora", ItemNames.list(items("diamond_block", 10, "gunpowder", 64)));
  }

  @Test
  void losDemasVanConSuNombreEnIngles() {
    assertEquals("3 light blue glazed terracotta", ItemNames.list(items("light_blue_glazed_terracotta", 3)));
  }

  @Test
  void siSonMuchosNombraTresYCuentaLosOtros() {
    assertEquals("2 faros, 2 arcos, 1 maza y otra cosa", ItemNames.list(items("beacon", 2, "bow", 2, "mace", 1, "tnt", 1)));
    assertEquals("2 faros, 2 arcos, 1 maza y otras 2 cosas", ItemNames.list(items("beacon", 2, "bow", 2, "mace", 1, "tnt", 1, "dirt", 1)));
  }
}

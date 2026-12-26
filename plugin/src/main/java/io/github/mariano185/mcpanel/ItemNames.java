package io.github.mariano185.mcpanel;

import com.google.gson.Gson;
import com.google.gson.reflect.TypeToken;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Cómo se dice cada ítem. Los más comunes están en {@code items.json}, en singular y plural, que también usa el panel. Es una tabla
 * propia: no usa los textos del juego.
 */
final class ItemNames {
  /** Cuántos se nombran en un mensaje, igual que en el panel: ver {@code src/lib/items.ts}. */
  private static final int NAMED = 3;

  private static final Map<String, List<String>> NAMES = read();

  private ItemNames() {}

  private static Map<String, List<String>> read() {
    try (var file = new InputStreamReader(ItemNames.class.getResourceAsStream("/items.json"), StandardCharsets.UTF_8)) {
      return new Gson().fromJson(file, new TypeToken<Map<String, List<String>>>() {}.getType());
    } catch (IOException error) {
      throw new UncheckedIOException(error);
    }
  }

  /** "10 bloques de diamante". Uno que no está en la tabla va con su nombre en inglés. */
  private static String count(String item, int amount) {
    var names = NAMES.getOrDefault(item, List.of(item.replace('_', ' ')));
    return amount + " " + (amount == 1 ? names.getFirst() : names.getLast());
  }

  /** "3 tridentes, 2 faros y 1 arco". Si son muchos, nombra los primeros y dice cuántos faltan. */
  static String list(Map<String, Integer> items) {
    var parts = items.entrySet().stream().limit(NAMED).map(item -> count(item.getKey(), item.getValue())).collect(Collectors.toCollection(ArrayList::new));
    var others = items.size() - parts.size();
    if (others > 0) parts.add(others == 1 ? "otra cosa" : "otras " + others + " cosas");
    var last = parts.removeLast();
    return parts.isEmpty() ? last : String.join(", ", parts) + " y " + last;
  }
}

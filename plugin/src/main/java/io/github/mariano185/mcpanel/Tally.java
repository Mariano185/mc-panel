package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.stream.Collectors;
import org.bukkit.Material;

/** Cuánto hay de cada cosa. Puede dar menos que cero, si se sacó más de lo que se puso. */
final class Tally {
  private final Map<String, Integer> amounts = new HashMap<>();

  void add(Material item, int amount) {
    if (item != Material.AIR) amounts.merge(item.getKey().getKey(), amount, Integer::sum);
  }

  /** Saca y devuelve lo que da más que cero, con lo que más hay primero. */
  Map<String, Integer> take() {
    var most = Comparator.<Map.Entry<String, Integer>>comparingInt(Map.Entry::getValue).reversed().thenComparing(Map.Entry::getKey);
    var taken = amounts.entrySet().stream()
        .filter(amount -> amount.getValue() > 0)
        .sorted(most)
        .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue, (a, _) -> a, LinkedHashMap::new));
    amounts.keySet().removeAll(taken.keySet());
    return taken;
  }

  /** Se olvida de lo que da menos que cero. */
  void forgiveDebts() {
    amounts.values().removeIf(amount -> amount <= 0);
  }

  static JsonObject toJson(Map<String, Integer> amounts) {
    var json = new JsonObject();
    amounts.forEach(json::addProperty);
    return json;
  }
}

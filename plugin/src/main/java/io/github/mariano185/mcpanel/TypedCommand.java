package io.github.mariano185.mcpanel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Un comando como lo escribieron, sin la barra ni el nombre del plugin. Si es un {@code execute}, es el que está adentro.
 *
 * @param labels lo que se escribió para llegar a él: para que ande hay que poder usarlos todos
 */
record TypedCommand(List<String> labels, String name, String args) {
  static TypedCommand parse(String typed) {
    var labels = new ArrayList<String>();
    var rest = typed.strip();
    if (rest.startsWith("/")) rest = rest.substring(1);
    while (true) {
      var parts = rest.split("\\s+", 2);
      var label = parts[0].toLowerCase(Locale.ROOT);
      var args = parts.length > 1 ? parts[1] : "";
      labels.add(label);
      var name = label.substring(label.indexOf(':') + 1);
      // Solo el primer "run": lo que sigue puede ser un mensaje, y no hay que mirar adentro.
      var run = (" " + args).split("\\srun\\s+", 2);
      if (!name.equals("execute") || run.length < 2) return new TypedCommand(List.copyOf(labels), name, args.strip());
      rest = run[1];
    }
  }
}

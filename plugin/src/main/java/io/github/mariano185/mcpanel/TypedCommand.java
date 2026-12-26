package io.github.mariano185.mcpanel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.function.Predicate;

/**
 * Un comando como lo escribieron, sin la barra ni el nombre del plugin. Si es un {@code execute}, es el que está adentro.
 *
 * @param labels lo que se escribió para llegar a él: para que ande hay que poder usarlos todos
 */
record TypedCommand(List<String> labels, String name, String args) {
  /** {@code exists} dice si hay un comando que se escribe así. */
  static TypedCommand parse(String typed, Predicate<String> exists) {
    var labels = new ArrayList<String>();
    var rest = typed.strip();
    if (rest.startsWith("/")) rest = rest.substring(1);
    while (true) {
      var label = firstWord(rest);
      var args = rest.substring(label.length()).strip();
      labels.add(label.toLowerCase(Locale.ROOT));
      var name = labels.getLast().substring(label.indexOf(':') + 1);
      var inside = name.equals("execute") ? commandInside(args, exists) : null;
      if (inside == null) return new TypedCommand(List.copyOf(labels), name, args);
      rest = inside;
    }
  }

  private static String firstWord(String text) {
    return text.split("\\s", 2)[0];
  }

  /**
   * Lo que sigue al {@code run} de un {@code execute}, o null si no hay. Otro {@code run} puede estar antes, como un nombre entre
   * comillas o un dato, y después, como parte de un mensaje: vale el primero que esté suelto y que tenga un comando atrás.
   */
  private static String commandInside(String args, Predicate<String> exists) {
    var depth = 0;
    var quote = '\0';
    for (var i = 0; i < args.length(); i++) {
      var c = args.charAt(i);
      if (quote != '\0') {
        if (c == '\\') i++;
        else if (c == quote) quote = '\0';
      } else if (c == '"' || c == '\'') quote = c;
      else if (c == '[' || c == '{') depth++;
      else if (c == ']' || c == '}') depth--;
      else if (depth == 0 && args.startsWith("run ", i) && (i == 0 || args.charAt(i - 1) == ' ')) {
        var inside = args.substring(i + 4).strip();
        if (exists.test(firstWord(inside).toLowerCase(Locale.ROOT))) return inside;
      }
    }
    return null;
  }
}

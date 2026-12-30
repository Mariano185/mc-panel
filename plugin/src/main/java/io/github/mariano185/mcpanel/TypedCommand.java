package io.github.mariano185.mcpanel;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Predicate;

/**
 * Un comando como lo escribieron, sin la barra ni el nombre del plugin. Si es un {@code execute} o un {@code return}, es el que está adentro.
 *
 * @param labels lo que se escribió para llegar a él: para que ande hay que poder usarlos todos
 */
record TypedCommand(List<String> labels, String name, String args) {
  /** Los que hacen otro comando, el que va después de {@code run}. */
  private static final Set<String> RUN_ANOTHER = Set.of("execute", "return");

  /** {@code exists} dice si hay un comando que se escribe así. */
  static TypedCommand parse(String typed, Predicate<String> exists) {
    // Se recorre una sola vez y sin copiar lo que falta: es texto de cualquiera, y puede venir armado para tardar.
    var labels = new ArrayList<String>();
    var text = typed.strip();
    var start = text.startsWith("/") ? 1 : 0;
    while (true) {
      var end = wordEnd(text, start);
      var label = text.substring(start, end).toLowerCase(Locale.ROOT);
      labels.add(label);
      var name = label.substring(label.indexOf(':') + 1);
      var args = nextWord(text, end);
      var inside = RUN_ANOTHER.contains(name) ? commandInside(text, args, exists) : -1;
      if (inside == -1) return new TypedCommand(List.copyOf(labels), name, text.substring(args));
      start = inside;
    }
  }

  private static int wordEnd(String text, int from) {
    var i = from;
    while (i < text.length() && !Character.isWhitespace(text.charAt(i))) i++;
    return i;
  }

  private static int nextWord(String text, int from) {
    var i = from;
    while (i < text.length() && Character.isWhitespace(text.charAt(i))) i++;
    return i;
  }

  /**
   * Dónde empieza lo que sigue al {@code run}, o -1 si no hay. Otro {@code run} puede estar antes, como un nombre
   * entre comillas o un dato, y después, como parte de un mensaje: vale el primero que esté suelto y que tenga un comando atrás.
   */
  private static int commandInside(String text, int from, Predicate<String> exists) {
    var depth = 0;
    var quote = '\0';
    for (var i = from; i < text.length(); i++) {
      var c = text.charAt(i);
      if (quote != '\0') {
        if (c == '\\') i++;
        else if (c == quote) quote = '\0';
      } else if (c == '"' || c == '\'') quote = c;
      else if (c == '[' || c == '{') depth++;
      else if (c == ']' || c == '}') depth--;
      else if (depth == 0 && text.startsWith("run ", i) && text.charAt(i - 1) == ' ') {
        var inside = nextWord(text, i + 4);
        if (exists.test(text.substring(inside, wordEnd(text, inside)).toLowerCase(Locale.ROOT))) return inside;
      }
    }
    return -1;
  }
}

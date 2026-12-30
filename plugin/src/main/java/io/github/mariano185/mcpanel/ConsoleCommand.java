package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;

/**
 * Un comando que no escribió un jugador: vino de la consola del server, donde también escribe el panel, o por RCON.
 *
 * @param text el comando entero, como lo escribieron
 * @param order lo distingue de los otros de la consola, para que el panel sepa de qué cuenta es. null si vino por RCON
 */
record ConsoleCommand(TypedCommand command, String text, String order) {
  /** Entra de sobra el más largo que se puede mandar desde el panel. */
  private static final int MAX_TEXT = 300;

  /** Dice de dónde salió lo que se anota. */
  void explain(JsonObject detail) {
    detail.addProperty("console", true);
    detail.addProperty("typed", CommandWatch.shorten(text, MAX_TEXT));
    if (order != null) detail.addProperty("order", order);
  }
}

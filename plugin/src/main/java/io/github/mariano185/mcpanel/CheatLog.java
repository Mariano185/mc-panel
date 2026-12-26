package io.github.mariano185.mcpanel;

import com.google.gson.JsonObject;
import java.util.function.Consumer;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.format.NamedTextColor;

/** Adónde va cada trampa: siempre al archivo, y algunas además al chat. */
final class CheatLog {
  /** Lo que sabe hacer {@link CheatFile#add}. */
  interface Notes {
    void add(String type, String player, JsonObject detail);
  }

  private final Notes notes;
  private final Consumer<Component> chat;

  CheatLog(Notes notes, Consumer<Component> chat) {
    this.notes = notes;
    this.chat = chat;
  }

  void note(String type, String player, JsonObject detail) {
    notes.add(type, player, detail);
  }

  /** Lo dice en el chat, para todos. */
  void announce(String message) {
    chat.accept(Component.text(message, NamedTextColor.YELLOW));
  }
}

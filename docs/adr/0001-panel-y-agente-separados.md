# El panel y el agente son dos procesos separados

Para manejar un server de Minecraft hacen falta permisos sobre su servicio y sus archivos, y una web es la parte más expuesta a errores. Por eso el panel corre sin privilegios y no toca nada: le pide las cosas al agente por un socket local, y el agente solo acepta una lista cerrada de acciones y valida cada parámetro. Así, una falla en la web no alcanza para ejecutar cualquier cosa en la máquina.

## Opciones consideradas

- **Un solo proceso con todos los permisos:** más simple, pero cualquier error en la web tendría el control de la máquina.
- **Un solo proceso sin privilegios que llama a programas con permisos especiales:** reparte las reglas entre el código y la configuración del sistema, y cuesta más probarlas.

## Consecuencias

- Todo lo nuevo que necesite una pantalla se suma primero a la lista del agente, con su validación y su test.
- El agente puede tener otra implementación por detrás. El server simulado de la demo usa la misma lista de acciones que el verdadero.
- La consola es la única entrada de texto libre: manda una línea a Minecraft y nunca a una shell.

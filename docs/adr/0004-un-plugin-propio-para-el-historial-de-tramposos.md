# El historial de tramposos sale de un plugin propio

El historial de tramposos cuenta quién se puso en creativo, qué sacó y a quién le dieron op, y también lo avisa en el chat del juego. El registro del server no tiene todo eso, y un agente en solo lectura no puede escribir en el chat. Por eso hacemos un plugin de Paper chico, que lo detecta, lo avisa y lo anota en un archivo que el agente solo lee.

## Opciones consideradas

- **Leer solo el registro del server:** no hay que instalar nada, pero no dice qué sacó ni qué construyó cada uno.
- **CoreProtect:** guarda los bloques y los cofres, y permite deshacer. Pero no registra lo que se saca del menú de creativo, que es lo que más importa, y hay que esperar a que soporte cada versión nueva del juego.

## Consecuencias

- El repo suma un segundo lenguaje, Java, con su propia compilación y sus tests.
- El agente copia el historial a su base, así que borrar el archivo del plugin no borra lo que ya se copió.
- No se puede deshacer lo que alguien rompió. Si hace falta, CoreProtect se puede sumar después.
- En creativo es el juego del jugador el que dice qué tiene en el inventario, y mover un ítem se parece a sacarlo del menú. Las cantidades pueden no ser exactas.

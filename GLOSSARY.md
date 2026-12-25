# Panel de Minecraft

Un panel web para mirar y manejar un server de Minecraft propio. Estas son las palabras que usan las pantallas, los issues y la documentación.

## Las partes

**Server**:
El server de Minecraft que se maneja.
_Evitar_: máquina, servidor web, instancia

**Panel**:
La web que se abre en el navegador. No toca el server: le pide las cosas al agente.
_Evitar_: dashboard, frontend, app

**Agente**:
Lo único que puede tocar el server.
_Evitar_: backend, daemon

**Server simulado**:
Un server de mentira, con jugadores inventados, que se comporta como el verdadero.
_Evitar_: mock, server de prueba

**Demo**:
El panel funcionando con el server simulado.

**Solo lectura**:
La forma de trabajo en que el agente mira el server pero no puede cambiar nada.

## Lo que se le pide al server

**Acción**:
Algo que el agente sabe hacer, dentro de una lista cerrada.
_Evitar_: comando, operación

**Comando**:
Una línea escrita para la consola de Minecraft.
_Evitar_: acción, instrucción

**Consola**:
El lugar del panel donde se lee lo que dice el server y se le escriben comandos.
_Evitar_: terminal, shell

**Registro**:
Lo que el server va dejando escrito sobre lo que pasa.
_Evitar_: log, consola

**Espera**:
Los 10 segundos que tienen los que juegan, desde el aviso en el chat hasta que el server empieza a guardar. No se cancela.
_Evitar_: cuenta regresiva, demora

**Guardando**:
El tramo entre que el server empieza a apagarse y que queda apagado, mientras guarda el mundo.
_Evitar_: apagando, deteniendo

**Con problemas**:
El estado del server cuando no logra arrancar, cuando un apagado no termina o hay que cortarlo a la fuerza, o cuando está prendido y el juego no contesta.
_Evitar_: error, roto

**Caída**:
El server se cortó sin que nadie lo pidiera, aunque después vuelva solo.
_Evitar_: apagado

**Actividad**:
Lo que pasó hace poco: entradas, salidas, arranques, apagados y caídas. También los arranques y apagados que salen mal. No incluye el chat.
_Evitar_: eventos, historial

**Historial de uso**:
Cómo anduvo el server a lo largo del tiempo: TPS, memoria, procesador y jugadores.
_Evitar_: actividad, estadísticas

**Hueco**:
Un rato del historial de uso sin datos, porque el server estaba apagado o no se lo pudo medir. No cuenta para el promedio.
_Evitar_: corte, cero

**Peor momento**:
Cuando una medida del historial de uso llegó a su peor valor: el TPS más bajo, o la memoria y el procesador más altos. En los jugadores es el momento con más gente.
_Evitar_: pico, máximo

## Los jugadores

**Conectado**:
El jugador que está dentro del server en este momento.
_Evitar_: online, activo

**Echar**:
Sacar a un jugador conectado, que puede volver a entrar.
_Evitar_: kickear, expulsar

**Banear**:
Impedir que un jugador vuelva a entrar.
_Evitar_: bloquear

**Estadísticas**:
Los números de un jugador: tiempo jugado, muertes, distancia y criaturas matadas.
_Evitar_: métricas

**Lista blanca**:
Los nombres que pueden entrar cuando está prendida. Es opcional.
_Evitar_: whitelist

**Paisaje**:
El dibujo de bloques del Inicio, que muestra si el server está prendido y quién juega. El login lo usa de fondo, siempre de noche. El detalle de un jugador tiene un pedazo, siempre de día.
_Evitar_: fondo, escena

**Muñequito**:
El dibujo de un jugador. En el paisaje del Inicio caminan los conectados. En el detalle de Jugadores está el elegido, que saluda si está conectado, duerme si no y tiene una reja si está baneado. La tabla muestra solo su cara.
_Evitar_: avatar, personaje, skin

**Globito**:
El mensaje del chat que aparece unos segundos arriba del muñequito que lo escribió.
_Evitar_: burbuja, tooltip

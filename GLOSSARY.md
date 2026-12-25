# Panel de Minecraft

Un panel web para mirar y manejar un server de Minecraft propio. Estas son las palabras que usan las pantallas, los issues y la documentación.

## Las partes

**Instalación**:
El panel funcionando en una máquina, con sus cuentas y sus servers.
_Evitar_: instancia, sitio

**Server**:
Uno de los servers de Minecraft de la instalación. Tiene un dueño y puede tener miembros.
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

## Las cuentas

**Cuenta**:
Alguien que entra al panel con su nombre y su contraseña. No es lo mismo que un jugador.
_Evitar_: usuario, perfil

**Invitación**:
Lo que el admin le da a alguien para que se cree una cuenta. Sirve una sola vez y vence.
_Evitar_: token, código

**Admin**:
La cuenta a cargo de la instalación. Crea las invitaciones y puede ver, apagar o borrar cualquier server, pero no usa su consola si no es miembro.
_Evitar_: superusuario, root

**Dueño**:
La cuenta que creó un server. Es la única que puede borrarlo y elegir sus miembros.
_Evitar_: creador, owner

**Miembro**:
Una cuenta que el dueño sumó a un server, con los permisos que le dio.
_Evitar_: invitado, colaborador

**Permiso**:
Lo que un miembro puede hacer en un server: prenderlo, apagarlo y reiniciarlo; echar, banear y manejar la lista blanca; o usar la consola. La consola equivale a ser operador en el juego. Mirar el estado, la actividad y el historial de uso no necesita ningún permiso.
_Evitar_: rol, privilegio

**Papelera**:
Donde queda un server borrado durante 7 días, por si fue un error. Mientras está ahí, el admin lo puede recuperar.
_Evitar_: tacho, borrados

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

**Bitácora**:
Lo que se hizo con trampas en un server: quién se puso en creativo o espectador, qué hizo y qué sacó mientras tanto, a quién le dieron o le quitaron op, los comandos que dan cosas o mueven gente y todo lo que se mandó desde la consola del panel, con la cuenta que lo mandó. La ven todos los que tienen acceso al server y no se borra.
_Evitar_: registro, log, historial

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

**Jugador**:
Alguien que juega en un server. Puede no tener cuenta en el panel.
_Evitar_: usuario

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

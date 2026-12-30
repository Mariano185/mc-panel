# Ejemplos para los tests

Todo es inventado: los jugadores no existen y las direcciones son de las reservadas para documentación. Lo que importa es el formato.

| Qué | De dónde sale el formato |
|---|---|
| Un mensaje de chat, con y sin `[Not Secure]` | Comprobado en un server Paper |
| La respuesta a `tps`, con sus códigos de color | Comprobado en un server Paper, con el server andando bien |
| El TPS bajo, con decimales o con `*` | Según Paper, sin comprobar |
| El aviso de atraso (`Can't keep up!`) | Según Paper, sin comprobar |
| Las entradas, las salidas, el arranque y el apagado | Comprobado en un server Paper |
| Las entradas y salidas con `System chat:` adelante | Visto en el registro de un server Paper |
| Las tres líneas que deja cada consulta por RCON | Visto en el registro de un server Paper |
| Los comandos de los jugadores (`issued server command`) | Visto en el registro de un server Paper |
| Lo que contesta `systemctl show` en cada situación | Salidas verdaderas de systemd 257, con servicios de prueba |
| Los nombres de algunos conectados en la consulta de estado (`players.sample`, en `test/fake-game.ts`) | Según la documentación de Minecraft, sin comprobar |
| `server/`: las estadísticas de un jugador (`play_time`, `mob_kills`, las distancias y que `deaths` puede faltar), y dónde se guardan | Visto en un server Paper |
| `server/`: los bans y la lista blanca | Comprobado en un server Paper |
| `server/`: los nombres (`usercache.json`) | Según la documentación de Minecraft y Paper, sin comprobar |
| Que un jugador también tiene un archivo en `players/data/`, aunque no tenga estadísticas | Según la documentación de Minecraft y Paper, sin comprobar |
| Lo que contesta Docker sobre un contenedor en cada situación, y su aviso de que alguien pidió apagarlo (`docker.json` y `docker-kill.json`), y lo que gasta (`docker-stats.json`) | Respuestas verdaderas de Docker 29.7 sin root, con contenedores de prueba. Quedó solo lo que usa el agente |
| `cgroup/`: memoria y procesador de un servicio | El formato de cgroup v2, con números inventados |

`paper-log.txt` incluye dos mensajes de chat que se hacen pasar por otra cosa. Se reconocen por el hilo que los escribe (`Async Chat Thread`), no por el texto. Los casos más raros del registro (rotación, líneas partidas, errores de varias líneas, contraseñas e IPs) están escritos en `real-server-log.test.ts`.

`server/` es la carpeta de un server inventado. Tiene jugadores completos (MateAmargo), con estadísticas que faltan (Lunita22, sin muertes) o sin ninguna (Cactus_7), uno repetido con dos UUID (ElZorro), uno con el archivo cortado a la mitad a propósito (PampaDev), un baneado, un nombre anotado de alguien que nunca entró (NuncaEntro) y unas estadísticas sin nombre. La fecha de cada archivo la ponen los tests.

En `systemctl.txt`, "terminó solo" es la situación más engañosa: systemd dice que se está deteniendo, igual que en un apagado pedido. La diferencia es `Job`, que solo tiene un número si alguien lo pidió.

El registro de ejemplo termina en `.txt` a propósito: git ignora los `.log`, para que nunca se suba uno verdadero.

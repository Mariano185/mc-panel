# Ejemplos para los tests

Todo es inventado: los jugadores no existen y las direcciones son de las reservadas para documentación. Lo que importa es el formato.

| Qué | De dónde sale el formato |
|---|---|
| Un mensaje de chat, con y sin `[Not Secure]` | Comprobado en un server Paper |
| La respuesta a `tps`, con sus códigos de color | Comprobado en un server Paper, con el server andando bien |
| El TPS bajo, con decimales o con `*` | Según Paper, sin comprobar |
| El aviso de atraso (`Can't keep up!`) | Según Paper, sin comprobar |
| Las entradas, las salidas, el arranque y el apagado | Según Paper, sin comprobar |
| Las entradas y salidas con `System chat:` adelante | Visto en el registro de un server Paper |
| Las tres líneas que deja cada consulta por RCON | Visto en el registro de un server Paper |
| Los comandos de los jugadores (`issued server command`) | Visto en el registro de un server Paper |
| Lo que contesta `systemctl show` en cada situación | Salidas verdaderas de systemd 257, con servicios de prueba |
| `cgroup/`: memoria y procesador de un servicio | El formato de cgroup v2, con números inventados |

`paper-log.txt` incluye dos mensajes de chat que se hacen pasar por otra cosa. Se reconocen por el hilo que los escribe (`Async Chat Thread`), no por el texto. Los casos más raros del registro (rotación, líneas partidas, errores de varias líneas, contraseñas e IPs) están escritos en `real-server-log.test.ts`.

En `systemctl.txt`, "terminó solo" es la situación más engañosa: systemd dice que se está deteniendo, igual que en un apagado pedido. La diferencia es `Job`, que solo tiene un número si alguien lo pidió.

El registro de ejemplo termina en `.txt` a propósito: git ignora los `.log`, para que nunca se suba uno verdadero.

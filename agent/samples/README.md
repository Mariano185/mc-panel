# Ejemplos para los tests

Todo es inventado: los jugadores no existen y las direcciones son de las reservadas para documentación. Lo que importa es el formato.

| Qué | De dónde sale el formato |
|---|---|
| Un mensaje de chat, con y sin `[Not Secure]` | Comprobado en un server Paper |
| La respuesta a `tps`, con sus códigos de color | Comprobado en un server Paper, con el server andando bien |
| El TPS bajo, con decimales o con `*` | Según Paper, sin comprobar |
| El aviso de atraso (`Can't keep up!`) | Según Paper, sin comprobar |
| Las entradas, las salidas, el arranque y el apagado | Según Paper, sin comprobar |
| Lo que contesta `systemctl show` en cada situación | Salidas verdaderas de systemd 257, con servicios de prueba |

`paper-log.txt` incluye dos mensajes de chat que se hacen pasar por otra cosa. Se reconocen por el hilo que los escribe (`Async Chat Thread`), no por el texto.

En `systemctl.txt`, "terminó solo" es la situación más engañosa: systemd dice que se está deteniendo, igual que en un apagado pedido. La diferencia es `Job`, que solo tiene un número si alguien lo pidió.

El registro de ejemplo termina en `.txt` a propósito: git ignora los `.log`, para que nunca se suba uno verdadero.

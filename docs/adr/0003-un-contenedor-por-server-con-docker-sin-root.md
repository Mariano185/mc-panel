# Cada server corre en su contenedor, con Docker sin root

El panel va a poder crear servers, y cada uno necesita su Java, su carpeta, su puerto y su memoria. Decidimos que cada server sea un contenedor, con Docker en modo rootless y un usuario propio. El Docker habitual corre como root, y quien puede hablarle controla la máquina: el agente volvería a tener todos los permisos que el [ADR 0001](0001-panel-y-agente-separados.md) le quitó.

## Opciones consideradas

- **Un proceso y un servicio de systemd por server, sin contenedores:** no hay que instalar nada más, pero hay que manejar un Java por versión y los servers no quedan separados entre sí.
- **Docker con root:** es más fácil de instalar, pero una falla del agente alcanza para tomar la máquina.

## Consecuencias

- El agente es lo único que habla con Docker. Arma cada contenedor con una plantilla fija, y nada de lo que llega del navegador se convierte en una opción de Docker. Aparte, el instalador prende un contenedor de prueba, que se borra solo, para saber si al server le va a llegar la IP de cada jugador.
- Se usa la imagen oficial de Java (`eclipse-temurin`), con la versión fija, y el programa que el server ya tiene en su carpeta. La primera idea era `itzg/minecraft-server`, que ya resuelve Paper, pero a un server que ya está armado le puede cambiar la configuración. Se vuelve a mirar cuando se creen servers desde el panel.
- El contenedor ve solo la carpeta de su server y no tiene ningún permiso especial. Hacia afuera abre solo el puerto del juego: el de RCON queda para la misma máquina.
- Docker sin root, como viene, le muestra al server la misma IP para todos los jugadores. Hay que configurarlo para que llegue la verdadera.
- Los contenedores separan los servers de un grupo de amigos. No están pensados para alojar a desconocidos.

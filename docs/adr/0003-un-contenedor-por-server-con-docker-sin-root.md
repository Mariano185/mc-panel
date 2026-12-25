# Cada server corre en su contenedor, con Docker sin root

El panel va a poder crear servers, y cada uno necesita su Java, su carpeta, su puerto y su memoria. Decidimos que cada server sea un contenedor, con Docker en modo rootless y un usuario propio. El Docker habitual corre como root, y quien puede hablarle controla la máquina: el agente volvería a tener todos los permisos que el [ADR 0001](0001-panel-y-agente-separados.md) le quitó.

## Opciones consideradas

- **Un proceso y un servicio de systemd por server, sin contenedores:** no hay que instalar nada más, pero hay que manejar un Java por versión y los servers no quedan separados entre sí.
- **Docker con root:** es más fácil de instalar, pero una falla del agente alcanza para tomar la máquina.

## Consecuencias

- El agente es lo único que habla con Docker. Arma cada contenedor con una plantilla fija, y nada de lo que llega del navegador se convierte en una opción de Docker.
- Se usa la imagen `itzg/minecraft-server` con la versión fijada, que ya resuelve Paper, Java y la consola.
- Los contenedores separan los servers de un grupo de amigos. No están pensados para alojar a desconocidos.

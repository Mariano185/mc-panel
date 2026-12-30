# Preparar la máquina para un server en Docker

Para manejar el server desde el panel, tiene que correr en un contenedor de un Docker **sin root**: quien le habla a un Docker con root maneja toda la máquina. El instalador revisa lo que el server necesita antes de instalar nada. Si falta algo dice qué es, pero no cambia la configuración de Docker: eso se hace acá, una sola vez.

Los pasos son para Debian 12 o más nuevo. En Ubuntu cambiá `debian` por `ubuntu` en las direcciones; en otros, la [guía oficial](https://docs.docker.com/engine/security/rootless/) dice qué cambia. Hace falta Docker 25 o más nuevo y Node 26.

En los ejemplos el usuario de Docker se llama `minecraft`, y su server está en `/home/minecraft/server`.

## 1. Docker y su usuario

Como root. El Docker que arranca con la instalación corre con root: se deja apagado.

```bash
apt-get update
apt-get install -y ca-certificates curl
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-rootless-extras dbus-user-session uidmap
systemctl disable --now docker.service docker.socket
```

El usuario es solo para esto: no le des `sudo` ni guardes otra cosa en su carpeta, porque el agente del panel corre con él. La última línea hace que sus servicios arranquen con la máquina, sin que nadie entre.

```bash
useradd --create-home --shell /bin/bash minecraft
loginctl enable-linger minecraft
```

Como ese usuario (`su - minecraft`):

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u)
dockerd-rootless-setuptool.sh install
```

## 2. Que el server vea la IP de cada jugador

De fábrica, un Docker sin root le muestra al server la misma IP para todos: banear la de uno los dejaría afuera a todos. Con la versión 3 de RootlessKit, que es la que viene con Docker 29, se arregla así. Como root:

```bash
echo br_netfilter > /etc/modules-load.d/docker.conf
modprobe br_netfilter
```

Como `minecraft`:

```bash
export XDG_RUNTIME_DIR=/run/user/$(id -u)
mkdir -p ~/.config/docker
echo '{ "userland-proxy": false }' > ~/.config/docker/daemon.json
systemctl --user restart docker
```

En un contenedor de Proxmox o LXC, `br_netfilter` se carga en la máquina de afuera.

## 3. Que el server termine de guardar al apagar la máquina

El sistema espera 2 minutos y después corta. Un mundo grande puede tardar más, así que Docker lo espera hasta 10. Como root:

```bash
unit=/etc/systemd/system/user@$(id -u minecraft).service.d
mkdir -p "$unit"
printf '[Service]\nTimeoutStopSec=11min\n' > "$unit/server.conf"
systemctl daemon-reload
```

Si la máquina es virtual o un contenedor, el host también tiene que esperar eso antes de cortarla: en Proxmox es el `down` de su orden de arranque.

## 4. La carpeta del server

Es solo para el server, así que no puede ser la personal del usuario. Tiene que ser suya y tener adentro `server.properties` y el programa del server con el nombre `paper.jar`. En `server.properties`, `server-ip` va vacío. Como root:

```bash
chown -R minecraft: /home/minecraft/server
```

Después, seguí con [la instalación](../README.md#instalarlo). Si el server ya anda en otra máquina, con systemd, está [cómo mudarlo](mudanza.md).

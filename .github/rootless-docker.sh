#!/bin/sh
# Deja andando un Docker sin root para el usuario de la prueba. El que trae la máquina de CI corre con root.
set -eu
runtime="/run/user/$(id -u)"

# El paquete que falta está en el repositorio de Docker.
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update -qq
sudo apt-get install -y -qq uidmap docker-ce-rootless-extras

# Ubuntu no deja que cualquier programa arme su propio espacio de usuarios, que es como funciona sin root.
sudo sysctl -q kernel.apparmor_restrict_unprivileged_userns=0
# Los servicios de un usuario arrancan aunque no haya iniciado sesión.
sudo loginctl enable-linger "$(id -un)"
until [ -S "$runtime/bus" ]; do sleep 0.5; done

export XDG_RUNTIME_DIR="$runtime" DBUS_SESSION_BUS_ADDRESS="unix:path=$runtime/bus"
# --force: el que corre con root queda prendido, y no molesta.
dockerd-rootless-setuptool.sh install --force
echo "XDG_RUNTIME_DIR=$runtime" >> "$GITHUB_ENV"

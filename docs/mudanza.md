# Mudar un server que ya anda a Docker

Para pasar a otra máquina un server que corre con systemd, con su panel, su historial y sus cuentas, y manejarlo desde ahí. Durante la copia el server está apagado, así que no se pierde nada de lo jugado. **En la máquina vieja no se borra nada**: si algo sale mal, se vuelve.

En los ejemplos, en la vieja el server está en `/srv/server` y su servicio es `minecraft.service`; en la nueva va a estar en `/home/minecraft/server`. Todos los pasos son como root.

## Antes de empezar

- Dejá lista la máquina nueva: [Docker, la IP de los jugadores y el apagado](docker.md), partes 1 a 3, y Node 26. Con la carpeta del server se sigue acá.
- Fijate que haya lugar: en la vieja para una copia comprimida, y en la nueva para eso y el server.
- Lo que hoy habla con el server desde afuera, como un bot por RCON, no va a llegar más: en Docker, RCON queda solo para la misma máquina.
- **Se puede ensayar.** Hacé los pasos 1 a 6, pero apenas termine la copia volvé a prender el viejo, como dice en [Volver atrás](#volver-atrás), y probá la nueva sin hacer el paso 7. Para la mudanza definitiva, apagá la copia desde el panel nuevo, borrá en la nueva `/home/minecraft/server`, `mudanza` y `mudanza.tar.gz`, y hacé todo de nuevo menos el paso 4.

## 1. Apagar el viejo

En la máquina vieja. El server guarda el mundo al apagarse, y no vuelve a prenderse solo:

```bash
systemctl disable --now minecraft.service mc-panel mc-panel-agent
```

## 2. Copiar

En la máquina vieja. El archivo tiene las contraseñas del server y las cuentas del panel: que no lo pueda leer nadie más.

```bash
umask 077
tar -czf mudanza.tar.gz -C /srv server -C /var/lib mc-panel mc-panel-accounts
```

Pasalo a la nueva, por ejemplo con `scp`.

## 3. Acomodar la carpeta

En la máquina nueva:

```bash
umask 077
mkdir mudanza
tar -xzf mudanza.tar.gz -C mudanza
mv mudanza/server /home/minecraft/server
sed -i 's/^server-ip=.*/server-ip=/' /home/minecraft/server/server.properties
chown -R minecraft: /home/minecraft/server
```

- Si el programa del server no se llama `paper.jar`, dejá al lado una copia con ese nombre, sin sacar el otro: hace falta para volver atrás.
- Si el server tiene [el plugin del panel](../README.md#el-plugin), reemplazalo por el de la versión que vas a instalar.

Si copiaste algo, repetí la última línea para que quede del usuario de Docker.

## 4. Instalar el panel

En la máquina nueva, con [el instalador](../README.md#instalarlo). La memoria es la que tenía el viejo en `-Xmx`, escrita así. Si al viejo se entraba por un proxy con HTTPS, todavía no le digas esa dirección: con ella se entra solo por ahí, y hasta el paso 7 lleva al viejo.

```bash
node mc-panel.ts install --dir /home/minecraft/server --docker-user minecraft --memory 4G --manage
```

El enlace que muestra para crear la cuenta de admin no hace falta: las cuentas vienen de la vieja.

## 5. Traer el historial y las cuentas

En la máquina nueva:

```bash
systemctl stop mc-panel mc-panel-agent
rm -f /var/lib/mc-panel/* /var/lib/mc-panel-accounts/*
cp mudanza/mc-panel/* /var/lib/mc-panel/
cp mudanza/mc-panel-accounts/* /var/lib/mc-panel-accounts/
chown -R minecraft:mc-panel /var/lib/mc-panel
chown -R mc-panel: /var/lib/mc-panel-accounts
systemctl enable --now mc-panel-agent mc-panel
```

## 6. Prenderlo y mirar

Entrá al panel nuevo con tu cuenta de siempre y prendé el server. Antes de avisarle a nadie, fijate que:

- estén el mundo, los inventarios, las estadísticas, los bans, el historial y las cuentas;
- anden los plugins, y el TPS sea el de siempre;
- anden los botones y los comandos del panel;
- a un jugador que entró se lo pueda banear con su IP: si en Jugadores dice que es la de Docker, volvé a la [parte 2](docker.md#2-que-el-server-vea-la-ip-de-cada-jugador).

## 7. Pasar a todos a la nueva

En el router, apuntá a la nueva el puerto del juego. Si al panel se entra desde afuera, poné el proxy en la nueva y decile al panel su dirección. En la máquina nueva:

```bash
echo PANEL_URL=https://panel.example.com >> /etc/mc-panel/panel.env
systemctl restart mc-panel
```

**No prendas el viejo mientras se juega en el nuevo**: serían dos mundos distintos, y después no se pueden juntar.

Cuando esté todo bien, borrá la copia de las dos máquinas: tiene contraseñas. En la nueva también sobra la carpeta `mudanza`.

## Volver atrás

En la máquina nueva. Espera a que el server guarde, y no vuelve a prenderse solo:

```bash
runuser -l minecraft -c 'DOCKER_HOST=unix:///run/user/$(id -u)/docker.sock docker stop mc-panel-server'
systemctl disable --now mc-panel mc-panel-agent
```

Si querés conservar lo que se jugó en la nueva, seguí con la parte que viene. Si no, en la vieja alcanza con prender todo de nuevo, y queda como el día de la mudanza:

```bash
systemctl enable --now minecraft.service mc-panel-agent mc-panel
```

Después, volvé a apuntar a la vieja el router y la dirección de afuera.

## Volver atrás con lo jugado

En la máquina nueva, con todo apagado:

```bash
umask 077
tar -czf vuelta.tar.gz -C /home/minecraft server -C /var/lib mc-panel mc-panel-accounts
```

En la máquina vieja, con `vuelta.tar.gz` ya copiado y todo apagado. Lo que había queda al lado, con `-antes` en el nombre:

```bash
umask 077
mkdir vuelta
tar -xzf vuelta.tar.gz -C vuelta
for old in /srv/server /var/lib/mc-panel /var/lib/mc-panel-accounts; do
  mv "$old" "$old-antes"
  mv "vuelta/$(basename "$old")" "$old"
  chown -R --reference="$old-antes" "$old"
done
systemctl enable --now minecraft.service mc-panel-agent mc-panel
```

Cuando esté todo bien, borrá lo que quedó con `-antes`, la carpeta `vuelta` y su copia: también tienen contraseñas.

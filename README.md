# Panel de Minecraft

Panel web para controlar un server de Minecraft propio: ver si está prendido, quién juega y cómo anda, y manejarlo sin entrar por SSH.

> En construcción. Con el server simulado ya andan el login, un Inicio con un paisaje animado que muestra en vivo el estado, quién juega, cómo anda y lo último de la bitácora, con botones para prenderlo, apagarlo y reiniciarlo, una Bitácora con quién entró, quién salió, cuándo se prendió, se apagó o se cayó y qué hizo cada cuenta desde el panel en los últimos 30 días, por día y con filtros, un Historial de tramposos con quién se puso en creativo o espectador, qué sacó y qué construyó ahí, quién recibió op y quién usó comandos para darse cosas o volar, una Consola para leer el registro en vivo, con filtros y un buscador, y mandarle comandos, y una pantalla de Jugadores con todos los que jugaron, sus números y si están conectados o baneados, desde donde se los puede echar, banear (por nombre, y también su IP) y sacarles el ban, y manejar la lista blanca, que es opcional. En Gráficos está la historia de las últimas 24 horas, 7 días o 30 días: TPS, memoria, procesador y jugadores, con el promedio y el peor momento de cada uno, también en una tabla. De un server de verdad se ve lo mismo y, si corre en Docker, también se lo puede manejar. Se puede instalar como servicio.

## Probarlo

No hace falta tener un server: la demo usa uno simulado, con jugadores inventados que entran, salen y charlan. Necesitás Node 26 o más nuevo.

```bash
npm ci
npm run demo
```

Después abrí http://127.0.0.1:4321. Entrá como `MateAmargo`, con la contraseña `demo`, y después escribí el código que muestra la pantalla. Para ver lo que ve un miembro, entrá como `ElZorro`, con la misma contraseña: puede prender y apagar, pero no ve la consola.

Para ver qué muestra el panel cuando algo sale mal, escribí en la Consola del panel, o en la terminal de la demo, `simular caida`, `simular arranque fallido` o `simular apagado trabado`. El server simulado contesta como Minecraft a los comandos comunes (`list`, `say`, `time set`, `kick`…), y `help` dice cuáles entiende. Con `gamemode creative Lunita22` u `op Cactus_7`, por ejemplo, queda anotada una trampa.

La demo solo se puede abrir desde la misma máquina. Para verla desde otro equipo de la red, por ejemplo un celular: `npm run demo -- --lan`.

## Cómo está armado

```
navegador ──HTTP──▶ panel (Astro + React) ──socket Unix──▶ agente ──▶ server de Minecraft
                    sin privilegios                        lista cerrada de acciones
```

- **El panel** es la parte web. No toca el server: le pide las cosas al agente.
- **El agente** es el único que puede tocar el server. Solo acepta las acciones de [`agent/actions.ts`](agent/actions.ts) y revisa cada parámetro. No usa ninguna dependencia de npm.
- **Los datos en vivo** llegan al navegador por SSE: primero una foto completa y después cada cambio.
- **La Consola es la única entrada de texto libre.** El agente recibe lo escrito como una sola línea para la consola de Minecraft, nunca para una shell, y rechaza con una explicación lo que tenga varias líneas, caracteres de control o más de 256 caracteres. Se manda sin confirmación, pero `stop` y `restart`, escritos como sea, pasan por Apagar y Reiniciar, que avisan a los que juegan.

Están separados para que un error en la web no alcance para ejecutar cualquier cosa en la máquina.

## Usarlo con un server de verdad

El agente puede seguir un server que corra en la misma máquina, como servicio de systemd o en un contenedor de Docker. Copiá `.env.example` como `.env` y completá:

| Variable | Qué es |
|---|---|
| `AGENT_MODE` | `real` si es un servicio de systemd, o `docker` si es un contenedor |
| `MINECRAFT_DIR` | La carpeta del server |
| `MINECRAFT_PORT` | El puerto del juego |
| `MINECRAFT_SERVICE` | Con `real`, el nombre de su servicio |
| `MINECRAFT_CONTAINER` | Con `docker`, el nombre de su contenedor |
| `DOCKER_SOCKET` | Con `docker`, el socket de un Docker [sin root](https://docs.docker.com/engine/security/rootless/), como `/run/user/1000/docker.sock` |
| `AGENT_READ_ONLY` | `false` para poder manejarlo. Solo con `docker`. Si falta, queda en `true` |
| `MINECRAFT_MEMORY` | Con `AGENT_READ_ONLY=false`, la memoria para el server, como `4G`. Se usa al crear el contenedor |
| `AGENT_HISTORY` | Dónde guarda el historial de uso, la bitácora y las trampas. Si falta, en `data/history.sqlite` |

Si falta algo o está mal, el agente no arranca y dice qué es. Hace falta systemd 251 o más nuevo, o Docker 25 o más nuevo, y `enable-status=true` en la configuración de Minecraft, que es como viene. Las estadísticas se buscan donde Minecraft las guarda desde la versión 26.1: con uno anterior, solo se ven los jugadores que nombran el registro y los bans. Si el puerto no es el del juego, el panel va a decir que el server está prendido pero no contesta.

**Cómo mira.** Cada 2 segundos le pregunta a systemd o a Docker por el server, y al juego por su estado, con la misma consulta que hace Minecraft para su lista de servers. No necesita permisos especiales. Si Docker no contesta, el panel lo dice y se recupera solo. En solo lectura, que es como viene, todas las acciones que cambian algo se rechazan.

**Cómo manda comandos.** Solo a un server en Docker y con `AGENT_READ_ONLY=false`. Escribe la línea tal cual en la entrada del contenedor, como si alguien la tipeara ahí, y la respuesta llega por el registro. Si el server está apagado o Docker no contesta, dice que no se pudo y el comando no queda esperando. A un server que corre con systemd solo se lo puede mirar.

**Cómo prende y apaga.** También solo con Docker y `AGENT_READ_ONLY=false`:

- **Prender** crea el contenedor la primera vez, con la imagen oficial de Java, el `paper.jar` de la carpeta y la memoria configurada. Si falta la imagen, la baja.
- **Apagar y Reiniciar** avisan en el chat y esperan 10 segundos, si hay alguien jugando. Después esperan a que el server guarde, sin límite: nunca lo cortan a la fuerza. Si tarda más de 3 minutos, el panel lo muestra con problemas. Reiniciar el agente en el medio no pierde el pedido.
- **Lo que se apaga a propósito queda apagado**, también si se reinicia la máquina. Si estaba prendido, vuelve solo.
- **Si se cae, vuelve solo.** Si no logra arrancar varias veces seguidas, deja de intentar y lo dice.
- **Un `stop` escrito en el juego** lo apaga, y vuelve solo. Para dejarlo apagado hay que usar el panel.

**Cómo maneja a los jugadores.** Con los comandos del juego, nunca editando sus archivos, y mira que hayan tenido efecto. Si no lo ve en unos segundos, dice que no lo pudo confirmar y no lo anota.

- **Banear también la IP** usa la de su última entrada en el registro. Al sacar el ban se liberan solo las IPs que tienen su nombre en el motivo: los bans hechos por fuera del panel no se tocan.
- **Según cómo Docker abra los puertos, el server puede ver a todos con la misma IP.** El agente se da cuenta y no la banea, tampoco desde la consola, porque quedarían todos afuera. El nombre se puede banear igual.
- **Una IPv6 no se puede banear**: el comando de Minecraft no la acepta.

También lee el registro del server (`logs/latest.log`) para la consola, los que están conectados y la bitácora. De los demás archivos de `MINECRAFT_DIR` salen los que jugaron alguna vez, con sus estadísticas, los bans y la lista blanca. Se miran cada 2 segundos, pero se leen solo cuando cambian, y si uno está dañado queda lo último que se pudo leer. Los números de alguien conectado pueden venir atrasados, porque el server los guarda cada tanto. Si el registro empezó con gente ya jugando, como pasa después de medianoche, a esos los nombra el juego en la consulta de estado; si no los nombra a todos, el panel avisa cuántos conectados no se sabe quiénes son. Las IPs no salen del agente: el panel solo sabe si la de un jugador está baneada y si se puede banear.

Una vez por minuto le pregunta el TPS por RCON, con la configuración de `server.properties`, lo que deja una línea en el registro. Lo único que guarda es su propia base: una muestra por minuto, la bitácora de los últimos 30 días, sin el chat, y las trampas que anota [el plugin](#el-plugin). Si la base está dañada o no hay espacio, sigue andando sin ella y lo avisa. De ahí salen los gráficos, así que al principio muestran poco y dicen desde cuándo hay historial.

## Instalarlo

Deja el panel siempre disponible en la red de casa, como dos servicios de systemd. Hace falta lo mismo que para mirar un server de verdad, y Node 26 en `/usr/local/bin` o `/usr/bin`. En la máquina del server no se compila nada: se baja una [versión publicada](https://github.com/Mariano185/mc-panel/releases). Como root:

```bash
curl -fLO https://github.com/Mariano185/mc-panel/releases/latest/download/mc-panel.ts
node mc-panel.ts install
```

Pregunta la carpeta del server, con qué corre, el puerto del juego, dónde abrir el panel y, si hay un proxy, la dirección de afuera. Si algo falla, saca lo que haya puesto. Después queda el comando `mc-panel`:

| Comando | Qué hace |
|---|---|
| `mc-panel update` | Pasa a la última versión. También acepta una en particular: `mc-panel update v0.1.0`. Si la nueva no anda, vuelve sola a la que estaba |
| `mc-panel rollback` | Vuelve a la versión anterior |
| `mc-panel admin` | Da un enlace para crear la cuenta de admin o, si ya está, cambiarle la contraseña. Sirve una sola vez y vence en 24 horas |
| `mc-panel uninstall` | Saca todo, con la configuración, las cuentas y el historial |

Nada se actualiza solo, y ninguno de estos comandos toca el server de Minecraft: sigue prendido, o apagado, como estaba. Antes de usar un archivo se compara con la suma de verificación publicada, y si no coincide no se instala.

- **El panel** corre con un usuario sin ningún permiso. No puede leer la carpeta del server, ni la configuración, ni manejar servicios.
- **El agente** corre con otro usuario, que tampoco es root. Si el server corre con systemd, puede leer la carpeta del server aunque sea privada, pero no escribir en ella, y de `/root` y `/home` no ve nada más.
- **Se abre solo en una dirección de la red de casa o de una VPN.** No abras su puerto a internet: va por HTTP, sin cifrar. Donde systemd puede filtrar direcciones, el panel además rechaza las de afuera. En un contenedor sin privilegios no puede, y el instalador lo avisa.

La configuración queda en `/etc/mc-panel`: `agent.env` para el agente y `panel.env` para el panel. El historial está en `/var/lib/mc-panel`, y las cuentas en `/var/lib/mc-panel-accounts`, que puede leer solo el panel.

### Con el server en Docker

Es lo que hace falta para manejar el server desde el panel, y no solo mirarlo. Primero hay que [preparar la máquina](docs/docker.md), una sola vez. Después, al instalar, decí qué usuario tiene el Docker sin root:

```bash
node mc-panel.ts install --docker-user minecraft
```

Antes de tocar nada revisa que ese Docker sirva, que el server vaya a ver la IP verdadera de cada jugador y que la máquina lo deje guardar al apagarse. Si falta algo dice qué es, y no instala.

- **Pregunta si querés manejarlo.** Si no, solo se lo mira, y figura apagado mientras no exista su contenedor. Para cambiarlo después, poné `AGENT_READ_ONLY=false` en `/etc/mc-panel/agent.env` y corré `systemctl restart mc-panel-agent`.
- **El agente corre con el usuario de Docker**, así que puede todo lo que puede ese usuario: por eso no tiene que tener nada más. El panel sigue con el suyo, que no llega ni a Docker ni a la carpeta del server.
- **El contenedor se llama `mc-panel-server`** y se crea la primera vez que prendés el server desde el panel. Desinstalar no lo apaga ni lo borra. Guarda la carpeta, el puerto y la memoria con que se creó: si cambiás algo de eso, apagá el server y borralo con `docker rm mc-panel-server`, con el usuario de Docker. Se crea de nuevo al prenderlo, y el mundo no se pierde, porque está en su carpeta.
- **Si el server ya anda con systemd**, está [cómo mudarlo a otra máquina](docs/mudanza.md), y cómo volver atrás.

### Mirar otro server

Si corre con systemd, cambiá sus datos en `agent.env` y la carpeta en los dos `server.conf` de `/etc/systemd/system/mc-panel.service.d` y `/etc/systemd/system/mc-panel-agent.service.d`. Después corré `systemctl daemon-reload` y `systemctl restart mc-panel-agent mc-panel`. Si va en Docker, conviene desinstalar el panel y volver a instalarlo, así revisa todo de nuevo: guardá antes las cuentas y el historial, como en [la mudanza](docs/mudanza.md).

### Atrás de un proxy con HTTPS

Vale desde la v0.2.0: las anteriores no tienen cuentas, así que no las abras a internet.

El panel habla HTTP. Para abrirlo con HTTPS se pone adelante un proxy en la misma máquina, que recibe a los visitantes y le pasa los pedidos al panel. Si es la única entrada, elegí `127.0.0.1` como dirección de esta máquina.

La dirección con la que se abre se dice al instalar (`--url https://panel.example.com`). Si ya está instalado, sumá `PANEL_URL=https://panel.example.com` en `/etc/mc-panel/panel.env` y corré `systemctl restart mc-panel`. Con eso:

- Los enlaces de invitación y de contraseña se arman con esa dirección.
- Se entra solo por ahí. El panel rechaza los formularios y las acciones que vengan de otro lado, también de la red de casa, y las cookies viajan solo por HTTPS.
- El navegador recuerda por un año que a ese nombre se entra siempre por HTTPS.
- No se puede pasar a una versión sin cuentas.
- Los intentos fallidos se cuentan por visitante. Su IP es la última de `X-Forwarded-For`, que es la que agrega el proxy, y solo se le cree a uno que esté en la misma máquina. En IPv6 se cuenta la red entera de cada uno.

El proxy tiene que agregar la IP de quien se conecta al final de `X-Forwarded-For`, o ponerla en lugar de lo que mandó el visitante. Si deja pasar ese encabezado sin sumar nada, un visitante puede inventarse una IP; si no lo manda, todos comparten el límite de intentos. También tiene que aguantar conexiones que pasan calladas más de 20 segundos: con un minuto alcanza.

Sin `PANEL_URL`, ese encabezado no se mira y el panel anda directo, por la red de casa.

## El plugin

En `plugin/` hay un plugin de Paper propio, en Java, que detecta quién hace trampa ([por qué](docs/adr/0004-un-plugin-propio-para-el-historial-de-tramposos.md)). Avisa en el chat del juego y anota cuándo alguien se pone en creativo o espectador, qué saca de ahí y cuánto estuvo cuando vuelve. Los bloques que puso y rompió en creativo los anota sin avisar, sumados por tipo y sin decir dónde, al terminar cada rato: si el server se cae en el medio, esos no quedan.

También anota y avisa quién recibe o pierde op, y quién se lo dio si se sabe. Mira quiénes lo tienen una vez por segundo, así que se entera aunque no haya sido con el comando o el server estuviera apagado. Los que ya tenían op la primera vez que arranca no figuran.

De los comandos anota, sin avisar, solo `give`, `item`, `xp`, `experience`, `enchant`, `effect`, `fly` y `god`, y solo si quien lo escribió tiene permiso para usarlo. Los anota aunque después el juego los rechace, por ejemplo por estar mal escritos. De los demás no llega nada al archivo, así que tampoco una contraseña.

Lo que se escribe en la consola del server también cuenta: esos comandos, y `op`, `deop` y `gamemode`, se anotan enteros. Si salió del panel, el historial dice qué cuenta lo mandó; si no, como cuando llega por RCON, dice que fue desde la consola. De la cuenta sabe solo el agente, que la reconoce por el texto y la hora: en el chat y en el archivo del plugin figura la consola. Lo que hacen los bloques de comandos no se anota: pueden repetirlo 20 veces por segundo, y para poner uno hacen falta op y creativo, que ya quedan anotados.

No tiene comandos ni configuración, y nadie queda exceptuado.

Es para Paper 26.4. Se instala a mano: copiá `mc-panel-plugin.jar`, que viene con cada versión, en la carpeta `plugins` del server y reinicialo. Si vas a actualizar los dos, actualizá primero el panel: lee lo que anotan las versiones anteriores del plugin, pero un panel viejo saltea lo que no conoce del plugin nuevo.

Escribe en `plugins/McPanel` un archivo por mes, con una línea JSON por hecho y los meses en UTC: [así se ve](plugin/example/cheats-2027-01.jsonl). Solo agrega al final, en un hilo aparte: si el disco no anda, el juego sigue y lo anotado espera. En `ops.json`, al lado, recuerda quiénes tenían op: si se borra, empieza de nuevo.

El agente copia lo anotado a su base, sin tocar los archivos, y el panel lo muestra en **Tramposos** y en el Inicio, a todos los que tienen acceso al server. No se borra nunca, aunque se borren los archivos, y si el agente estuvo apagado se pone al día al volver. Si el plugin no está, o el server arrancó sin él, lo avisa: que no haya nada anotado no quiere decir que nadie hizo trampa.

Para compilarlo no hace falta Java, pero sí Docker: `npm run plugin`.

## Las cuentas

Cada persona entra con su nombre y su contraseña. La primera cuenta es la de admin: el instalador muestra un enlace para crearla, y si no la tenés, `mc-panel admin` da otro (`npm run admin` cuando corrés el panel a mano). Si venís de la v0.1.0, que tenía una sola contraseña para todos, después de actualizar corré `mc-panel admin`. Si volvés a ella, sigue andando con la contraseña de antes; con una dirección de afuera, no se puede. Si te olvidaste la contraseña del admin, el mismo comando da un enlace para poner otra, que cierra las sesiones abiertas y apaga el código.

El admin invita a los demás desde **Cuentas**: cada invitación es un enlace que sirve una sola vez y vence a los 7 días. Con ella se crea una cuenta en el panel, que sola no da acceso a ningún server.

El dueño de un server suma cuentas desde **Miembros** y marca si ven Jugadores, Gráficos y Consola. El Inicio, el historial de tramposos y la bitácora los ven siempre, menos los comandos, que son para quien ve la consola. También marca lo que hacen:

- **Prender y apagar**: también reiniciar.
- **Manejar jugadores**: echar, banear y cambiar la lista blanca. Incluye ver Jugadores.
- **Mandar comandos**: incluye ver Consola, y equivale a ser operador en el juego. Marcáselo solo a alguien de mucha confianza. Para apagar o reiniciar escribiendo `stop` o `restart` hace falta también el de prender y apagar.

Sin nada de eso, entran solo a mirar. Cambiarlo o sacar a alguien vale en el momento, aunque tenga el panel abierto. El admin ve, prende y apaga cualquier server, pero no lee la consola de uno ajeno ni maneja sus jugadores, salvo que el dueño se lo marque.

Prender, apagar, reiniciar, echar, banear y cambiar la lista blanca queda en la bitácora con la cuenta que lo hizo, como "MateAmargo apagó el server". Lo ven todos los que entran al server.

Los comandos mandados desde la Consola también quedan, con su texto y con quién los mandó, pero les llegan solo a los que pueden ver la consola. De uno que puede llevar una contraseña, como `login` o `authme`, queda cuál se usó y nada más.

En **Mi cuenta** cada uno ve dónde la tiene abierta, cierra las que no reconoce y cambia su contraseña. También activa el **código al entrar**: además de la contraseña se pide el de una app como Google Authenticator (TOTP), y cada uno sirve una sola vez. Para el admin es obligatorio.

Si alguien se olvidó la contraseña o perdió el celular, el admin le crea un enlace desde **Cuentas**. Sirve una sola vez, vence en 24 horas, y con él esa persona elige otra contraseña y se apaga su código. Hasta que lo use, la vieja sigue andando.

De las contraseñas se guarda solo un hash (scrypt), y de los enlaces y las sesiones también. La clave del código se guarda tal cual, porque hace falta para calcularlo: cuidá la base del panel y sus copias. La sesión dura 30 días. 5 intentos fallidos, de contraseña o de código, bloquean esa IP durante 15 minutos, y 20 bloquean la cuenta, vengan de donde vengan. Los navegadores donde ya entraste tienen su propio límite: así, nadie te deja afuera probando contraseñas con tu nombre. Si se entra por un proxy, hay que [decírselo al panel](#atrás-de-un-proxy-con-https): si no, todos los visitantes comparten el límite.

## Hasta dónde llega cada uno

Hay que confiar en quien recibe **Mandar comandos**: en el juego puede todo lo que puede un operador.

- **Puede** darse cosas, dar op, banear, cambiar el mundo y usar los comandos de todos los plugins. Aunque no tenga marcado **Manejar jugadores**, con un comando puede hacer lo mismo.
- **Puede hacer trampa sin que quede como tal.** En el historial de tramposos van [los comandos de esa lista](#el-plugin), y hay otras formas de conseguir algo, como `loot` o `setblock`. Lo que mandó queda igual en la bitácora por 30 días, con su cuenta, para quien ve la consola. Si parece llevar una contraseña, queda solo qué comando fue.
- **No puede** apagar ni reiniciar desde el panel sin ese permiso, tampoco adentro de un `execute`. Pero si se da op y entra al juego, ahí un `/stop` lo apaga sin aviso, y vuelve solo. También puede dejar el server inutilizable, por ejemplo llenándolo de monstruos.
- **No puede** salir de Minecraft: lo que escribe nunca pasa por una shell. Pero si un plugin deja cargar otros plugins, con eso corre programas adentro del contenedor del server.

Si alguien llega a controlar una parte, con el server en Docker:

| Si controla | Puede | No puede |
|---|---|---|
| El server, por ejemplo con un plugin malicioso | Leer y cambiar todo lo de su carpeta, inventar lo que dice el registro y lo que anota el plugin, y salir a la red como cualquier programa de esa máquina. No hay topes de procesador, memoria ni disco, así que puede dejarla sin lugar | Hablarle a Docker, ver otros archivos de la máquina ni las cuentas del panel, entrar a lo que la máquina abre solo para ella, o borrar lo que ya quedó en los historiales |
| El panel | Todo lo que se puede pedir desde el panel, a nombre de cualquier cuenta, y leer las cuentas | Hablarle a Docker ni leer la carpeta del server |
| El agente | Todo lo que puede el usuario de Docker: manejar sus contenedores, y cambiar la carpeta del server y los historiales. Por eso ese usuario no tiene que tener nada más | Ser root, ni leer las cuentas del panel |

Cada cuenta puede pedir hasta 60 cambios de corrido, y después uno por segundo.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run demo` | Compila el panel y lo levanta con el server simulado |
| `npm run dev` | Lo mismo sin compilar: se recarga al cambiar el código |
| `npm test` | Compila y corre los tests, que hablan con el agente por su socket y con el panel por HTTP, y revisan los cálculos difíciles |
| `npm run admin` | Da un enlace para crear la cuenta de admin o, si ya está, cambiarle la contraseña |
| `npm run e2e` | Compila y prueba las pantallas en un navegador. La primera vez necesita `npx playwright install chromium` |
| `npm run check` | Revisa los tipos |
| `npm run build` | Compila el panel, con sus dependencias adentro |
| `npm run plugin` | Compila y prueba el plugin en un contenedor. Queda en `plugin/target/` |
| `npm run plugin:paper` | Además lo carga en un Paper descartable, sin abrir puertos. Al correrlo aceptás el [EULA de Minecraft](https://aka.ms/MinecraftEULA) para ese server |
| `npm run test:container` | Prueba el agente con un contenedor de verdad, donde corre un server de mentira. Hace falta un Docker sin root |
| `npm run demo:paper` | Levanta un Paper descartable en un contenedor, con el plugin, y el panel para manejarlo. Hace falta un Docker sin root. Al cortarlo no queda nada prendido ni guardado, salvo las imágenes de Docker que bajó. También aceptás el EULA para ese server |
| `npm run package` | Compila y arma en `release/` los archivos de una versión |
| `npm run test:install` | Instala, actualiza y desinstala de verdad los archivos de `release/`. Como root, y solo en una máquina descartable con systemd |
| `npm run test:machines` | Lo mismo con el server en Docker, en máquinas recién hechas que se reinician. Son contenedores con todos los permisos: solo para la máquina de CI |
| `npm run agent` y `npm start` | Corren por separado el agente y el panel compilado |

---

Proyecto personal, sin relación con Mojang ni Microsoft. Licencia [MIT](LICENSE).

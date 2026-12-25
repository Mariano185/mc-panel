# Panel de Minecraft

Panel web para controlar un server de Minecraft propio: ver si está prendido, quién juega y cómo anda, y manejarlo sin entrar por SSH.

> En construcción. Con el server simulado ya andan el login, un Inicio con un paisaje animado que muestra en vivo el estado, quién juega, cómo anda y lo último que pasó, con botones para prenderlo, apagarlo y reiniciarlo, una Consola para leer el registro en vivo, con filtros y un buscador, y mandarle comandos, y una pantalla de Jugadores con todos los que jugaron, sus números y si están conectados o baneados, desde donde se los puede echar, banear (por nombre, y también su IP) y sacarles el ban, y manejar la lista blanca, que es opcional. En Gráficos está la historia de las últimas 24 horas, 7 días o 30 días: TPS, memoria, procesador y jugadores, con el promedio y el peor momento de cada uno, también en una tabla. De un server de verdad se ve lo mismo, por ahora sin poder cambiar nada.

## Probarlo

No hace falta tener un server: la demo usa uno simulado, con jugadores inventados que entran, salen y charlan. Necesitás Node 26 o más nuevo.

```bash
npm ci
npm run demo
```

Después abrí http://127.0.0.1:4321. La contraseña es `demo`.

Para ver qué muestra el panel cuando algo sale mal, escribí en la Consola del panel, o en la terminal de la demo, `simular caida`, `simular arranque fallido` o `simular apagado trabado`. El server simulado contesta como Minecraft a los comandos comunes (`list`, `say`, `time set`, `kick`…), y `help` dice cuáles entiende.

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

## Mirar un server de verdad

El agente puede seguir un server que corra como servicio de systemd en la misma máquina. Copiá `.env.example` como `.env` y completá:

| Variable | Qué es |
|---|---|
| `AGENT_MODE` | `real` |
| `MINECRAFT_DIR` | La carpeta del server |
| `MINECRAFT_SERVICE` | El nombre de su servicio |
| `MINECRAFT_PORT` | El puerto del juego |
| `AGENT_HISTORY` | Dónde guarda el historial de uso y la actividad. Si falta, en `data/history.sqlite` |

Si falta algo o está mal, el agente no arranca y dice qué es. Hace falta systemd 251 o más nuevo, y `enable-status=true` en la configuración de Minecraft, que es como viene. Las estadísticas se buscan donde Minecraft las guarda desde la versión 26.1: con uno anterior, solo se ven los jugadores que nombran el registro y los bans. Si el puerto no es el del juego, el panel va a decir que el server está prendido pero no contesta.

**Solo mira.** Cada 2 segundos le pregunta a systemd por el servicio y al juego por su estado, con la misma consulta que hace Minecraft para su lista de servers. No necesita permisos especiales. `AGENT_READ_ONLY` viene prendida: todas las acciones que cambian algo se rechazan, y para un server de verdad ni siquiera están programadas.

También lee el registro del server (`logs/latest.log`) para la consola, los que están conectados y la actividad. De los demás archivos de `MINECRAFT_DIR` salen los que jugaron alguna vez, con sus estadísticas, los bans y la lista blanca. Se miran cada 2 segundos, pero se leen solo cuando cambian, y si uno está dañado queda lo último que se pudo leer. Los números de alguien conectado pueden venir atrasados, porque el server los guarda cada tanto. Si el registro empezó con gente ya jugando, como pasa después de medianoche, a esos los nombra el juego en la consulta de estado; si no los nombra a todos, el panel avisa cuántos conectados no se sabe quiénes son. Las IPs no salen del agente: el panel solo sabe si la de un jugador está baneada.

Una vez por minuto le pregunta el TPS por RCON, con la configuración de `server.properties`, lo que deja una línea en el registro. Lo único que escribe es su propia base: una muestra por minuto y la actividad de los últimos 30 días, sin el chat. Si la base está dañada o no hay espacio, sigue andando sin ella y lo avisa. De ahí salen los gráficos, así que al principio muestran poco y dicen desde cuándo hay historial.

## La contraseña

El panel tiene un solo usuario y no arranca sin una contraseña configurada. Para crearla:

```bash
npm run password
```

Pide la contraseña sin mostrarla y devuelve la línea que va en el `.env`. Ahí queda solo un hash (scrypt), y con otra contraseña se cierran todas las sesiones abiertas. La sesión dura 30 días, y 5 intentos fallidos bloquean esa IP durante 15 minutos. El bloqueo mira la IP de la conexión, así que está pensado para entrar directo al panel, sin un proxy en el medio.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run demo` | Compila el panel y lo levanta con el server simulado |
| `npm run dev` | Lo mismo sin compilar: se recarga al cambiar el código |
| `npm test` | Compila y corre los tests, que hablan con el agente por su socket y con el panel por HTTP, y revisan los cálculos difíciles |
| `npm run password` | Pide una contraseña y devuelve el valor para el `.env` |
| `npm run e2e` | Compila y prueba las pantallas en un navegador. La primera vez necesita `npx playwright install chromium` |
| `npm run check` | Revisa los tipos |
| `npm run build` | Compila el panel |
| `npm run agent` y `npm start` | Corren por separado el agente y el panel compilado |

---

Proyecto personal, sin relación con Mojang ni Microsoft. Licencia [MIT](LICENSE).

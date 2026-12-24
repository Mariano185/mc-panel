# Panel de Minecraft

Panel web para controlar un server de Minecraft propio: ver si está prendido, quién juega y cómo anda, y manejarlo sin entrar por SSH.

> En construcción. Por ahora están el agente simulado, el login y un Inicio con un paisaje animado que muestra en vivo el estado, quién juega, cómo anda y lo último que pasó, con botones para prenderlo, apagarlo y reiniciarlo.

## Probarlo

No hace falta tener un server: la demo usa uno simulado, con jugadores inventados que entran, salen y charlan. Necesitás Node 26 o más nuevo.

```bash
npm ci
npm run demo
```

Después abrí http://127.0.0.1:4321. La contraseña es `demo`.

Para ver qué muestra el panel cuando algo sale mal, escribí en la terminal de la demo `simular caida`, `simular arranque fallido` o `simular apagado trabado`.

La demo solo se puede abrir desde la misma máquina. Para verla desde otro equipo de la red, por ejemplo un celular: `npm run demo -- --lan`.

## Cómo está armado

```
navegador ──HTTP──▶ panel (Astro + React) ──socket Unix──▶ agente ──▶ server de Minecraft
                    sin privilegios                        lista cerrada de acciones
```

- **El panel** es la parte web. No toca el server: le pide las cosas al agente.
- **El agente** es el único que puede tocar el server. Solo acepta las acciones de [`agent/actions.ts`](agent/actions.ts) y revisa cada parámetro. No usa ninguna dependencia de npm.
- **Los datos en vivo** llegan al navegador por SSE: primero una foto completa y después cada cambio.

Están separados para que un error en la web no alcance para ejecutar cualquier cosa en la máquina.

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

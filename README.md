# Panel de Minecraft

Panel web para controlar un server de Minecraft propio: ver si está prendido, quién juega y cómo anda, y manejarlo sin entrar por SSH.

> En construcción. Por ahora están el agente simulado y una página mínima que muestra el estado.

## Probarlo

No hace falta tener un server: la demo usa uno simulado, con jugadores inventados que entran, salen y charlan. Necesitás Node 26 o más nuevo.

```bash
npm ci
npm run demo
```

Después abrí http://127.0.0.1:4321.

## Cómo está armado

```
navegador ──HTTP──▶ panel (Astro + React) ──socket Unix──▶ agente ──▶ server de Minecraft
                    sin privilegios                        lista cerrada de acciones
```

- **El panel** es la parte web. No toca el server: le pide las cosas al agente.
- **El agente** es el único que puede tocar el server. Solo acepta las acciones de [`agent/actions.ts`](agent/actions.ts) y revisa cada parámetro. No usa ninguna dependencia de npm.

Están separados para que un error en la web no alcance para ejecutar cualquier cosa en la máquina.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run demo` | Levanta el agente simulado y el panel |
| `npm test` | Corre los tests, que hablan con el agente por su socket |
| `npm run check` | Revisa los tipos |
| `npm run build` | Compila el panel |
| `npm run agent` y `npm start` | Corren por separado el agente y el panel compilado |

---

Proyecto personal, sin relación con Mojang ni Microsoft. Licencia [MIT](LICENSE).

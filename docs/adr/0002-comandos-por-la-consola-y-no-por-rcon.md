# Los comandos van por la consola del server y no por RCON

RCON es el camino habitual para mandar comandos desde afuera, pero algunos plugins no contestan por ahí y cada conexión deja líneas en el registro. Por eso el agente escribe los comandos en la entrada del server, como si alguien los tipeara, y lee la respuesta en el registro. El estado sale de la consulta del protocolo del juego, que no deja rastro. RCON queda solo para el TPS, con una única conexión que se mantiene abierta.

## Consecuencias

- La respuesta de un comando no vuelve con el pedido: llega como una línea más del registro. Por eso, después de una acción como banear, el agente comprueba el resultado.
- El server tiene que correr en un contenedor ([ADR 0003](0003-un-contenedor-por-server-con-docker-sin-root.md)): Docker deja escribirle en la entrada, y el texto llega tal cual. La primera idea era una sesión de `screen`, pero hay que escapar los símbolos que interpreta. A un server que corre como servicio de systemd solo se lo puede mirar.
- Si RCON no está disponible, falta el TPS pero lo demás sigue andando.

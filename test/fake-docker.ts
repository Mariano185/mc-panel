import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as listenTcp, type AddressInfo, type Server, type Socket } from "node:net";
import type { TestContext } from "node:test";

const read = (name: string) => JSON.parse(readFileSync(new URL(`../agent/samples/${name}`, import.meta.url), "utf8"));
/** Lo que contesta Docker sobre un contenedor en cada situación, y su aviso de que alguien pidió apagarlo. */
const samples: Record<string, { Id: string; State: Record<string, unknown>; RestartCount: number } | null> = read("docker.json");
const KILL = read("docker-kill.json");
const STATS = read("docker-stats.json");

/** La red que arma Docker: el contenedor ve a los que entran con la IP de la puerta de enlace. */
const NETWORKS: Record<string, object> = { bridge: { Gateway: "172.17.0.1", IPAddress: "172.17.0.2", IPPrefixLen: 16, IPv6Gateway: "", GlobalIPv6Address: "", GlobalIPv6PrefixLen: 0 } };

const iso = (at: number) => new Date(at).toISOString();

/** Una situación de ejemplo, con las horas (en milisegundos) y los datos que necesite el test. */
export function container(sample: string, { startedAt, finishedAt, ports, ...state }: { startedAt?: number; finishedAt?: number; /** Los que abre en esta máquina. */ ports?: number[]; [property: string]: unknown } = {}, restarts?: number) {
  const found = samples[sample];
  if (found === undefined) throw new Error(`No hay un ejemplo "${sample}"`);
  if (!found) return null;
  const times = { ...(startedAt !== undefined && { StartedAt: iso(startedAt) }), ...(finishedAt !== undefined && { FinishedAt: iso(finishedAt) }) };
  return { ...found, Config: { OpenStdin: true, StdinOnce: false }, NetworkSettings: { Networks: NETWORKS, Ports: Object.fromEntries((ports ?? []).map((port) => [`${port}/tcp`, [{ HostIp: "127.0.0.1", HostPort: String(port) }]])) }, RestartCount: restarts ?? found.RestartCount, State: { ...found.State, ...times, ...state } };
}

export type FakeContainer = ReturnType<typeof container>;

/** Un Docker de mentira en su propio socket, con un solo contenedor. Contesta como el verdadero. */
export async function startFakeDocker(t: TestContext, name = "server-de-prueba") {
  const dir = await mkdtemp(join(tmpdir(), "mc-panel-"));
  const connections = new Set<Socket>();
  /** Los contenedores que no son el del server, por su nombre: contestan con qué IP ven a quien entra. */
  const others = new Map<string, Server>();
  const docker = {
    socketPath: join(dir, "docker.sock"),
    container: null as FakeContainer,
    /** Cuándo pidió alguien que se apague. */
    killedAt: null as number | null,
    /** Lo que gasta el contenedor. */
    usage: { memoryBytes: 0, cachedBytes: 0, cpuUsec: 0 },
    /** Si falta, contesta bien. */
    answer: null as ((request: IncomingMessage, response: ServerResponse) => void) | null,
    /** Si corre sin root. */
    rootless: true,
    /** Con qué IP ve un contenedor a los que entran. null si ve la verdadera, y "" si no deja entrar a nadie. */
    seenAs: null as string | null,
    /** Lo que le pidieron que cree. */
    created: [] as any[],
    /** Los contenedores de prueba que siguen prendidos. */
    others,
    /** Si guarda y cierra apenas se lo piden. Si no, cuando se llame a `finishStop`. */
    stopsAtOnce: true,
    finishStop: () => {},
    /** Si ya tiene la imagen de Java. */
    images: true,
    /** Cuánto tarda en bajarla. */
    pullDelayMs: 0,
    /** Por qué no la puede bajar. */
    pullProblem: null as string | null,
    /** Cuánto tarda en prenderlo. */
    startDelayMs: 0,
    /** Por qué no puede prender el contenedor. */
    startProblem: null as string | null,
    /** Lo que recibió el server en su entrada, tal cual. */
    input: "",
    /** Lo que recibiría apenas prenda. */
    waitingInput: "",
    /** Cuánto tarda en pasarle al server lo que se le escribe. */
    inputDelayMs: 0,
    /** Lo que pasa justo después de escribirle, antes de que se lo pase al server. */
    onInput: null as (() => void) | null,
    /** Lo que hace el server con cada línea que le llega. */
    onLine: (_line: string) => {},
    /** Lo que le pidieron: el método y la dirección, sin la versión. */
    requests: [] as string[],
    close: () => new Promise<void>((resolve) => {
      server.close(() => resolve());
      for (const connection of connections) connection.destroy();
    }),
    open: () => new Promise<void>((resolve) => server.listen(docker.socketPath, resolve)),
  };
  const server = createServer((request, response) => {
    const { pathname, searchParams } = new URL(request.url!, "http://docker");
    const path = pathname.replace(/^\/v1\.\d+/, "");
    docker.requests.push(`${request.method} ${path}`);
    if (docker.answer) return docker.answer(request, response);
    const send = (status: number, body: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body) + "\n");
    const { container: current } = docker;
    if (path === "/info") return send(200, { SecurityOptions: ["name=seccomp,profile=builtin", ...(docker.rootless ? ["name=rootless"] : []), "name=cgroupns"] });
    if (path === "/containers/create") {
      let body = "";
      request.on("data", (chunk) => (body += chunk)).on("end", () => {
        const asked = { name: searchParams.get("name"), ...JSON.parse(body) };
        if (!docker.images) return send(404, { message: `No such image: ${asked.Image}` });
        docker.created.push(asked);
        if (asked.name !== name) {
          others.set(asked.name, listenTcp((socket) => void socket.end(docker.seenAs ?? socket.remoteAddress!)));
          return send(201, { Id: asked.name, Warnings: [] });
        }
        docker.container = container("creado");
        send(201, { Id: samples["creado"]!.Id, Warnings: [] });
      });
      return;
    }
    if (path === "/images/create") {
      setTimeout(() => {
        docker.images = !docker.pullProblem;
        send(200, docker.pullProblem ? { errorDetail: { message: docker.pullProblem }, error: docker.pullProblem } : { status: "Status: Downloaded newer image" });
      }, docker.pullDelayMs);
      return;
    }
    const [, , otherName, action] = path.split("/");
    const other = others.get(otherName!);
    if (other && action === "start") return void other.listen(0, "0.0.0.0", () => response.writeHead(204).end());
    if (other && action === "json") {
      const [asked] = Object.keys(docker.created.at(-1).ExposedPorts);
      return send(200, { NetworkSettings: { Ports: { [asked!]: [{ HostIp: "0.0.0.0", HostPort: String((other.address() as AddressInfo).port) }] } } });
    }
    if (other && action === "kill") {
      others.delete(otherName!);
      other.close();
      return response.writeHead(204).end();
    }
    if (path === `/containers/${name}/start`) {
      if (!current) return send(404, { message: `No such container: ${name}` });
      if (docker.startProblem) return send(500, { message: docker.startProblem });
      if ((current.State as { Running?: unknown }).Running) return response.writeHead(304).end();
      setTimeout(() => {
        docker.container = container("prendido", { startedAt: Date.now() });
        response.writeHead(204).end();
      }, docker.startDelayMs);
      return;
    }
    if (path === `/containers/${name}/stop` || path === `/containers/${name}/restart`) {
      // Sin límite: con uno, Docker lo corta a la fuerza cuando se vence.
      if (searchParams.get("t") !== "-1") return send(500, { message: "falta t=-1" });
      const startedAt = Date.parse((current!.State as { StartedAt: string }).StartedAt);
      docker.killedAt = Date.now();
      const pending = docker.finishStop;
      docker.finishStop = () => {
        docker.finishStop = () => {};
        docker.container = path.endsWith("restart") ? container("prendido", { startedAt: Date.now() + 2 }) : container("apagado pedido", { startedAt, finishedAt: Date.now() });
        response.writeHead(204).end();
        pending();
      };
      if (docker.stopsAtOnce) docker.finishStop();
      return;
    }
    if (path === "/events") {
      const since = Number(searchParams.get("since")) * 1000;
      const seen = docker.killedAt !== null && docker.killedAt >= since;
      return response.writeHead(200, { "content-type": "application/json" }).end(seen ? JSON.stringify({ ...KILL, time: Math.floor(docker.killedAt! / 1000), timeNano: docker.killedAt! * 1e6 }) + "\n" : "");
    }
    if (current && path === `/containers/${current.Id}/stats`) {
      // Docker cuenta la memoria con los archivos en caché adentro, y el procesador en nanosegundos.
      const { memoryBytes, cachedBytes, cpuUsec } = docker.usage;
      return send(200, { ...STATS, cpu_stats: { cpu_usage: { total_usage: cpuUsec * 1000 } }, memory_stats: { usage: memoryBytes + cachedBytes, stats: { file: cachedBytes } } });
    }
    if (!current || path !== `/containers/${name}/json`) return send(404, { message: `No such container: ${name}` });
    send(200, current);
  });
  // También las de la entrada, que dejan de ser del servidor HTTP: si queda una abierta, no termina de cerrar.
  server.on("connection", (socket) => {
    connections.add(socket);
    socket.on("error", () => {}).on("close", () => connections.delete(socket));
  });
  // Como el verdadero: pasa a ser una conexión directa con la entrada, y la cierra cuando ya le pasó todo al server.
  server.on("upgrade", (request, socket) => {
    const { pathname, searchParams } = new URL(request.url!, "http://docker");
    const path = pathname.replace(/^\/v1\.\d+/, "");
    docker.requests.push(`${request.method} ${path}`);
    if (!docker.container || path !== `/containers/${name}/attach` || searchParams.get("stdin") !== "1" || searchParams.get("stream") !== "1") {
      return void socket.end('HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"message":"No such container"}\n');
    }
    const { Status: status } = docker.container.State as { Status?: unknown };
    if (status === "paused") return void socket.end('HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{"message":"container is paused"}\n');
    socket.write("HTTP/1.1 101 UPGRADED\r\nContent-Type: application/vnd.docker.raw-stream\r\nConnection: Upgrade\r\nUpgrade: tcp\r\n\r\n");
    // Con el server apagado, lo que se escribe queda esperando a que prenda.
    const isOn = status === "running";
    socket.on("data", (text: Buffer) => {
      if (docker.onInput) return docker.onInput();
      docker[isOn ? "input" : "waitingInput"] += text;
      if (isOn) for (const line of text.toString().split("\n").filter(Boolean)) docker.onLine(line);
    });
    socket.on("end", () => isOn && setTimeout(() => socket.end(), docker.inputDelayMs));
  });
  await docker.open();
  t.after(async () => {
    await docker.close();
    for (const other of others.values()) other.close();
    await rm(dir, { recursive: true, force: true });
  });
  return docker;
}

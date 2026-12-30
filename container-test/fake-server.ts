import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { MAVEN_IMAGE } from "../scripts/docker.ts";

/** Deja en esa carpeta el server de mentira, compilado como paper.jar. */
export async function buildFakeServer(dir: string, docker: (...args: string[]) => Promise<string>) {
  copyFileSync("container-test/FakeServer.java", join(dir, "FakeServer.java"));
  // Se compila con la otra imagen: la de correr no trae el compilador.
  await docker("run", "--rm", "-v", `${dir}:/w`, "-w", "/w", MAVEN_IMAGE, "sh", "-c", "javac FakeServer.java && jar cfe paper.jar FakeServer *.class && rm *.class FakeServer.java");
}

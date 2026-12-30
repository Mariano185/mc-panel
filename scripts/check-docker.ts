// Mira si esta máquina puede tener el server en Docker, sin cambiar nada. Si falta algo, dice qué es y cómo se arregla.
// Lo corre "mc-panel install" con el usuario de Docker, antes de instalar.
import { userInfo } from "node:os";
import { Docker, DockerDown } from "../agent/docker.ts";

const { username, uid } = userInfo();
const docker = new Docker(process.env.DOCKER_SOCKET ?? `/run/user/${uid}/docker.sock`);

/** Si hay un Docker que sirva. Sin él, lo demás no se puede mirar. */
async function dockerProblems(): Promise<string[]> {
  if (uid === 0) return ["Docker no puede ser el de root: quien le habla maneja toda la máquina. Instalalo para un usuario que no tenga nada más."];
  try {
    const { status, text } = await docker.ask("GET", "/info");
    if (status === 400 && text.includes("too new")) return ["Ese Docker es viejo: hace falta la versión 25 o una más nueva. Actualizalo."];
    if (status !== 200) return [`Docker contestó ${status}: ${text.trim()}`];
    const { SecurityOptions = [] } = JSON.parse(text) as { SecurityOptions?: string[] };
    return SecurityOptions.includes("name=rootless") ? [] : ["Ese Docker corre con root: quien le habla maneja toda la máquina. Hace falta uno sin root."];
  } catch (error) {
    if (!(error instanceof DockerDown)) throw error;
    return [`No hay un Docker sin root andando para ${username}. Si en esta máquina hay uno, corre con root y no sirve.`];
  }
}

const problems = await dockerProblems();
if (problems.length > 0) {
  console.error(["Así no se puede tener el server en Docker:", ...problems.map((problem) => `- ${problem}`)].join("\n"));
  console.error("Cómo preparar la máquina: https://github.com/Mariano185/mc-panel/blob/main/docs/docker.md");
  process.exit(1);
}

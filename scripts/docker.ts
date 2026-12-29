import { readFileSync } from "node:fs";

/** El socket de un Docker sin root, y el entorno para que el programa `docker` use el mismo. */
export const DOCKER_SOCKET = process.env.DOCKER_SOCKET ?? `${process.env.XDG_RUNTIME_DIR}/docker.sock`;
export const DOCKER_ENV = { ...process.env, DOCKER_HOST: `unix://${DOCKER_SOCKET}` };

/** La imagen con la que se compila Java. */
export const MAVEN_IMAGE = /(?<= )maven:\S+/.exec(readFileSync("package.json", "utf8"))![0];

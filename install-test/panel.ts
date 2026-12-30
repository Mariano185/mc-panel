import { turnOnCode } from "../test/panel.ts";
import { submit } from "../test/browser.ts";

const PASSWORD = "una clave de prueba";

/** Un panel instalado, visto por su admin: crea la cuenta con el enlace que mostró el instalador. */
export async function openPanel(output: string) {
  const link = /http:\/\/[\d.]+:\d+\/invitacion\/[\w-]{43}/.exec(output)?.[0];
  if (!link) throw new Error(`No dio el enlace para crear la cuenta:\n${output}`);
  const url = new URL(link).origin;
  const { cookie } = await submit(link, { name: "Ada_1", password: PASSWORD });
  await turnOnCode(url, cookie!, PASSWORD);
  return panelAt(url, cookie!);
}

/** Un panel donde ya se entró. */
export function panelAt(url: string, cookie: string) {
  const ask = async (action: string, params = {}) => {
    const response = await fetch(`${url}/api/servers/1/action`, { method: "POST", headers: { origin: url, cookie, "content-type": "application/json" }, body: JSON.stringify({ action, params }) });
    const { data, error } = (await response.json()) as { data?: any; error?: string };
    if (error !== undefined) throw new Error(`${action}: ${error}`);
    return data;
  };
  /** Espera hasta que algo que cuenta el panel sea como se quiere. Mientras no conteste, sigue. */
  const until = async (action: string, done: (data: any) => boolean) => {
    let last: unknown;
    for (const deadline = Date.now() + 90_000; Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 500))) {
      last = await ask(action).catch((error: Error) => error);
      if (!(last instanceof Error) && done(last)) return last as any;
    }
    throw new Error(`No pasó a tiempo. Lo último de ${action}: ${last instanceof Error ? last.message : JSON.stringify(last)}`);
  };
  return { cookie, ask, until, reaches: (state: string) => until("server.status", (status) => status.state === state) };
}

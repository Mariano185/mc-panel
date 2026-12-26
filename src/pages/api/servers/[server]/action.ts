import type { APIRoute } from "astro";
import type { ActionName } from "../../../../../agent/actions.ts";
import { AgentError, askAgent } from "../../../../lib/agent.ts";

const HTTP_STATUS: Record<AgentError["code"], number> = {
  invalid_request: 400,
  invalid_params: 400,
  read_only: 403,
  unknown_action: 404,
  not_found: 404,
  invalid_state: 409,
  needs_confirmation: 409,
  internal: 500,
  unreachable: 503,
};

/** Le pasa la acción al agente, que es el que sabe cuáles existen y cuándo se pueden hacer. */
export const POST: APIRoute = async ({ request }) => {
  try {
    const { action, params = {} } = await readBody(request);
    return Response.json({ data: await askAgent(action as ActionName, params as never) });
  } catch (error) {
    if (!(error instanceof AgentError)) throw error;
    return Response.json({ code: error.code, error: error.message }, { status: HTTP_STATUS[error.code] });
  }
};

async function readBody(request: Request): Promise<{ action: string; params?: unknown }> {
  const body = await request.json().catch(() => null);
  if (typeof body?.action !== "string") throw new AgentError("invalid_request", "El pedido está mal armado.");
  return body;
}

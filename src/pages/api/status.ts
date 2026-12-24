import type { APIRoute } from "astro";
import { AgentError, askAgent } from "../../lib/agent.ts";

export const GET: APIRoute = async () => {
  try {
    return Response.json(await askAgent("server.status", {}));
  } catch (error) {
    if (!(error instanceof AgentError)) throw error;
    return Response.json({ error: error.message }, { status: 503 });
  }
};

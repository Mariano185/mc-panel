import type { TestContext } from "node:test";

export async function eventually(check: () => boolean, what: string, timeoutMs = 1000) {
  for (const limit = Date.now() + timeoutMs; Date.now() < limit; ) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`No pasó a tiempo: ${what}`);
}

/** Abre los datos en vivo como una pestaña y los va juntando. */
export async function openTab(t: TestContext, { url, cookie: logIn }: { url: string; cookie: () => string }, cookie = logIn()) {
  const connection = new AbortController();
  t.after(() => connection.abort());
  const response = await fetch(`${url}/api/servers/1/events`, { headers: { cookie }, signal: connection.signal });
  const tab = {
    status: response.status,
    /** Si le pide a los proxies que no junten lo que manda. */
    buffering: response.headers.get("x-accel-buffering"),
    contentType: response.headers.get("content-type"),
    events: [] as any[],
    ended: false,
    close: () => connection.abort(),
    /** Espera un evento posterior al último que se esperó. */
    next: async (type: string, matches: (event: any) => boolean = () => true, timeoutMs?: number) => {
      let found: number;
      await eventually(() => (found = tab.events.findIndex((event, i) => i >= seen && event.type === type && matches(event))) !== -1, `"${type}"`, timeoutMs);
      seen = found! + 1;
      return tab.events[found!];
    },
  };
  let seen = 0;
  void (async () => {
    let buffer = "";
    for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
      const messages = (buffer + chunk).split("\n\n");
      buffer = messages.pop()!;
      for (const message of messages) {
        const data = /^data: (.*)$/m.exec(message)?.[1];
        if (data) tab.events.push(JSON.parse(data));
      }
    }
  })().catch(() => {}).finally(() => (tab.ended = true));
  return tab;
}

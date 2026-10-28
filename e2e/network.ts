import type { BrowserContext, WebSocketRoute } from "@playwright/test";

/** Keep real application traffic, but make offline mean no HTTP or WebSocket traffic
 * in every engine. Firefox and WebKit can retain an already-open socket in offline mode. */
export async function controlOfflineNetwork(context: BrowserContext) {
  let offline = false;
  const connections = new Map<WebSocketRoute, WebSocketRoute>();
  await context.routeWebSocket(/^ws:\/\/127\.0\.0\.1:3210\//, async client => {
    if (offline) { await client.close(); return; }
    const server = client.connectToServer();
    connections.set(client, server);
    client.onClose(async (code, reason) => {
      if (connections.delete(client)) await server.close({ code, reason });
    });
    server.onClose(async (code, reason) => {
      if (connections.delete(client)) await client.close({ code, reason });
    });
  });
  return async (value: boolean) => {
    offline = value;
    await context.setOffline(value);
    if (value) {
      const active = [...connections.entries()];
      connections.clear();
      await Promise.all(active.flatMap(([client, server]) => [client.close(), server.close()]));
    }
  };
}

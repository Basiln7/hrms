import type { Server } from 'node:http';

/**
 * How long the API keeps an idle connection open: longer than the proxy in front of it keeps
 * its own idle connections to the API (Caddy: 2 minutes; nginx's upstream keep-alive and cloud
 * load balancers: 60 seconds or less). Then the proxy, never the API, closes an idle connection.
 *
 * The other way round (Node's default is 5 seconds), the proxy can send a request down a
 * connection at the moment the API closes it. The request is lost, and Caddy answers 502 for
 * whatever it cannot safely send again: a check-in, a leave request, an upload. The load test of
 * 19 Dec 2026 met it in every run (plan.md, D109).
 */
export const KEEP_ALIVE_MS = 130_000;

export function keepConnectionsOpen(server: Server): Server {
  server.keepAliveTimeout = KEEP_ALIVE_MS;
  return server;
}

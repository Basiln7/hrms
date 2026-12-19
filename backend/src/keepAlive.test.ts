/*
 * The API keeps idle connections open longer than the proxy in front of it (D109), so the proxy
 * never sends a request down a connection the API is just closing. Checked on real sockets.
 */
import { Agent, createServer, request, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { describe, expect, it } from 'vitest';
import { KEEP_ALIVE_MS, keepConnectionsOpen } from './http/keepAlive';

/** Caddy keeps idle connections to the API for 2 minutes unless told otherwise. */
const CADDY_KEEPALIVE_MS = 120_000;

function serve(kept: boolean) {
  const server = createServer((_req, res) => res.end('ok'));
  if (kept) keepConnectionsOpen(server);
  return new Promise<{ server: Server; port: number }>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
  });
}

function get(port: number, agent: Agent) {
  return new Promise<{ body: string; socket: Socket }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/', agent }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => (body += chunk));
      res.on('end', () => resolve({ body, socket: req.socket as Socket }));
    });
    req.on('error', reject);
    req.end();
  });
}

const closeServer = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()));

describe('idle connections', () => {
  it('stay open longer than Caddy keeps them, where Node by itself closes them after 5 seconds', async () => {
    expect(KEEP_ALIVE_MS).toBeGreaterThan(CADDY_KEEPALIVE_MS);
    const kept = await serve(true);
    const plain = await serve(false);
    const agents = [new Agent({ keepAlive: true, maxSockets: 1 }), new Agent({ keepAlive: true, maxSockets: 1 })];
    const first = [await get(kept.port, agents[0]!), await get(plain.port, agents[1]!)];
    const closed = first.map(({ socket }) => {
      const state = { closed: false };
      socket.once('close', () => (state.closed = true));
      return state;
    });

    // Node by itself closes after 5 seconds (recent versions a second later than they tell the client).
    await new Promise((resolve) => setTimeout(resolve, 7_500));
    expect(closed.map((state) => state.closed)).toEqual([false, true]);
    const again = await get(kept.port, agents[0]!);
    expect(again.body).toBe('ok');
    expect(again.socket).toBe(first[0]!.socket);

    for (const agent of agents) agent.destroy();
    await Promise.all([closeServer(kept.server), closeServer(plain.server)]);
  }, 20_000);

  it('are closed at once when the server shuts down, however long they could be kept', async () => {
    const kept = await serve(true);
    const agent = new Agent({ keepAlive: true });
    const { socket } = await get(kept.port, agent);
    const started = performance.now();
    await Promise.all([new Promise<void>((resolve) => socket.once('close', () => resolve())), closeServer(kept.server)]);
    expect(performance.now() - started).toBeLessThan(1_000);
    agent.destroy();
  });
});

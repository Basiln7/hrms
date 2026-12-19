import { createApp } from './app';
import { config } from './config';
import { disconnect } from './db';
import { keepConnectionsOpen } from './http/keepAlive';
import { DatabaseUnreachableError, startServices } from './startup';

try {
  await startServices({ serverless: false });
} catch (error) {
  if (!(error instanceof DatabaseUnreachableError)) throw error;
  console.error(`[api] ${error.message}`);
  console.error(error.kind);
  process.exit(1);
}

const listening = () => console.log(`[api] listening on http://${config.host ?? 'localhost'}:${config.port} · database "${config.dbName}" · ${config.env}`);
const server = keepConnectionsOpen(config.host ? createApp().listen(config.port, config.host, listening) : createApp().listen(config.port, listening));

// Finish in-flight requests and close the database connection before exiting. Idle
// connections are closed at once (Node does that in close()), however long they may be kept.
async function shutdown(signal: string) {
  console.log(`[api] ${signal} received, shutting down`);
  server.close(async () => {
    await disconnect();
    process.exit(0);
  });
  // Do not hang forever on a stuck connection.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

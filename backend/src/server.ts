import { createApp } from './app';
import { config } from './config';
import { disconnect } from './db';
import { DatabaseUnreachableError, startServices } from './startup';

try {
  await startServices({ serverless: false });
} catch (error) {
  if (!(error instanceof DatabaseUnreachableError)) throw error;
  console.error(`[api] ${error.message}`);
  console.error(error.kind);
  process.exit(1);
}

const server = createApp().listen(config.port, () => {
  console.log(`[api] listening on http://localhost:${config.port} · database "${config.dbName}" · ${config.env}`);
});

// Finish in-flight requests and close the database connection before exiting.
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

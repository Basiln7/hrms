import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from './app';
import { DatabaseUnreachableError, startServices } from './startup';

/*
 * The API as a Vercel function. `npm run build:vercel` builds this file into
 * .vercel/output/functions/api.func, and Vercel sends it every request under /api; the web app's
 * own files are served by Vercel (see backend/build-vercel.mjs).
 *
 * An instance connects once, on its first request, and keeps the connection for every request
 * after it. If it cannot reach the database, that request is answered with 503 and the next one
 * tries again, so a database that was briefly away does not leave an instance broken.
 */

type App = ReturnType<typeof createApp>;
let ready: Promise<App> | null = null;

function start(): Promise<App> {
  ready ??= startServices({ serverless: true })
    .then(() => createApp({ serveWeb: false }))
    .catch((error: unknown) => {
      ready = null;
      throw error;
    });
  return ready;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  let app: App;
  try {
    app = await start();
  } catch (error) {
    // Only the kind of error is written to the log: the driver's message can name the address.
    console.error(`[api] ${error instanceof DatabaseUnreachableError ? `${error.message} (${error.kind})` : 'Could not start.'}`);
    if (!(error instanceof DatabaseUnreachableError)) console.error(error);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'The HRMS cannot reach its database right now. Please try again in a moment.' }));
    return;
  }
  app(req as Parameters<App>[0], res as Parameters<App>[1]);
}

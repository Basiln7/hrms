import { config } from './config';
import { connect, db } from './db';
import { productionWarnings } from './production';
import { objectStore } from './storage';
import { ensureAdmins, rebuildAdmins } from './services/admins';
import { settleUnfinished } from './services/corrections';
import { settleLeaveUnfinished, SUBMITTING_GRACE_MS } from './services/leave';

/*
 * What the API does before it answers its first request, in one place for both ways it runs:
 *
 * - `npm start` (server.ts): one long-lived server, started alone. Nothing else is answering
 *   yet, so it may mend whatever a stop left half done, in full.
 * - Vercel (vercel.ts): a serverless function. A new instance can start at any moment while
 *   others are in the middle of requests, so it only does what is safe alongside them.
 */

export interface StartOptions {
  serverless: boolean;
}

export async function startServices({ serverless }: StartOptions): Promise<void> {
  try {
    await connect(config.mongoUri, config.dbName, { serverless });
  } catch (error) {
    throw new DatabaseUnreachableError(error);
  }

  // The employee records are the truth about who is an Admin; the guard list follows them.
  // A serverless instance only creates the list if it is missing (see ensureAdmins).
  if (serverless) await ensureAdmins();
  else await rebuildAdmins();

  // An approval that was decided but not yet applied to its day is finished now. Safe alongside
  // other servers: applying one is the same work the approvals list does whenever it is read.
  const settled = await settleUnfinished();
  if (settled > 0) console.log(`[api] Finished ${settled} approved ${settled === 1 ? 'correction' : 'corrections'} that had not been applied yet.`);

  // The same for leave. A request still being sent may belong to another instance that is
  // sending it right now, so a serverless instance leaves alone any younger than the grace period.
  const leaveSettled = await settleLeaveUnfinished(serverless ? SUBMITTING_GRACE_MS : 0);
  if (leaveSettled > 0) console.log(`[api] Finished ${leaveSettled} leave ${leaveSettled === 1 ? 'request' : 'requests'} that had been left half way.`);

  // Where photos and CVs go, said once, with what is still to move when R2 was set up later.
  const bucket = objectStore();
  if (bucket) {
    const inMongo = await db().employeeFiles.countDocuments({ data: { $exists: true } });
    const leftovers = await db().fileLeftovers.estimatedDocumentCount();
    console.log(`[api] Photos and CVs go to ${bucket.description}.${inMongo > 0 ? ` ${inMongo} are still in MongoDB: npm run files-to-r2 moves them.` : ''}${leftovers > 0 ? ` ${leftovers} old ones could not be deleted from the bucket: npm run files-to-r2 deletes them.` : ''}`);
  }

  if (config.proxySecret) console.log('[api] Answers only requests forwarded by the web app’s host (PROXY_SECRET); the web app is served there.');

  if ((await db().employees.estimatedDocumentCount()) === 0) console.log('[api] Nobody exists yet. Create the company and its first Admin with: npm run create-admin');

  // What should be put right before real records go in. Said once, at the start, where whoever runs the server reads.
  if (config.isProduction) for (const warning of productionWarnings(config, { leftoverSetupCode: Boolean(process.env.SETUP_CODE) })) console.warn(`[api] Before going live: ${warning}`);
}

/**
 * MongoDB could not be reached, or its indexes could not be made. It carries only the kind of
 * error, never the driver's message or the error itself: those can name the address, and the
 * address may carry a password.
 */
export class DatabaseUnreachableError extends Error {
  readonly kind: string;
  constructor(error: unknown) {
    super('Could not reach MongoDB. Is it running, is MONGODB_URI right, and may this server connect to it?');
    this.name = 'DatabaseUnreachableError';
    this.kind = error instanceof Error ? error.name : 'Unknown error';
  }
}

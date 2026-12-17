import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { envFilesFor, readMongoAddress } from './production';

/** Set to true by the build (`backend/build.mjs`). The built server is the production one. */
declare const __DELTA_BUILT__: boolean | undefined;
const built = typeof __DELTA_BUILT__ !== 'undefined';

// Every setting comes from the environment. A file beside this package's package.json fills
// in what the environment does not say (Node's built-in loader: a real environment variable
// always wins, so a host can configure the server with no file at all). The file is found from
// where this code is, not from the folder a command happened to be run in.
for (const name of envFilesFor({ built, test: process.env.NODE_ENV === 'test' })) {
  const file = fileURLToPath(new URL(`../${name}`, import.meta.url));
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}

const parsed = z
  .object({
    // The built server is for production unless it is told otherwise: forgetting to say so
    // must not start it with development's open defaults.
    NODE_ENV: z.enum(['development', 'test', 'production']).default(built ? 'production' : 'development'),
    /** The port the API listens on. */
    API_PORT: z.coerce.number().int().positive().optional(),
    /** What hosting platforms set. Honoured in production only: see `port` below. */
    PORT: z.coerce.number().int().positive().optional(),
    MONGODB_URI: z.string().min(1).optional(),
    MONGODB_DB: z.string().min(1).default('delta_hrms'),
    /** Comma-separated origins the browser app is served from. */
    WEB_ORIGIN: z.string().min(1).optional(),
    SESSION_DAYS: z.coerce.number().positive().default(30),
    /** How many proxies stand between the browser and this server. See `trustProxy` below. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).optional(),
  })
  .safeParse(process.env);

// Names the setting and what is wrong with it, never its value: some of them are secrets.
if (!parsed.success) throw new Error(`These settings are not right: ${parsed.error.issues.map((issue) => `${issue.path.join('.')} (${issue.message})`).join(', ')}. See backend/.env.example.`);
const env = parsed.data;

const isProduction = env.NODE_ENV === 'production';

/**
 * Running on Vercel, which says so in VERCEL=1 and names the deployment's own addresses. There
 * the API sits behind Vercel's edge, which sets the forwarded address and protocol itself and
 * does not pass on what a caller claims; and the web app's address is known without being told.
 */
const vercel = process.env.VERCEL === '1';
const vercelOrigins = vercel ? [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL].filter((host): host is string => Boolean(host)).map((host) => `https://${host}`) : [];
const webOrigin = env.WEB_ORIGIN ?? (vercelOrigins.length > 0 ? vercelOrigins.join(',') : undefined);

// Production runs on what it is told, never on a development default.
const missing = (['MONGODB_URI', 'WEB_ORIGIN'] as const).filter((name) => isProduction && !(name === 'WEB_ORIGIN' ? webOrigin : env[name]));
if (missing.length > 0) throw new Error(`Set ${missing.join(' and ')} before starting in production. See backend/.env.production.example.`);

if (env.MONGODB_URI && !readMongoAddress(env.MONGODB_URI).valid) throw new Error('MONGODB_URI must start with mongodb:// or mongodb+srv://. See backend/.env.example.');


export const config = {
  env: env.NODE_ENV,
  isProduction,
  isTest: env.NODE_ENV === 'test',
  // In production the API serves the web app too, so the platform's PORT is its port. In
  // development PORT belongs to whatever starts the web app (Vite, a preview tool), and the
  // API taking it would put both on one port: there it listens on API_PORT or 4200.
  port: env.API_PORT ?? (isProduction ? env.PORT : undefined) ?? 4200,
  mongoUri: env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017',
  dbName: env.MONGODB_DB,
  webOrigins: (webOrigin ?? 'http://localhost:5174').split(',').map((origin) => origin.trim()).filter(Boolean),
  sessionDays: env.SESSION_DAYS,
  // A proxy passes the browser's address on in a header. The server believes that header only
  // from as many proxies as it is told are in front of it; believing it from anyone would let
  // a caller name any address, and so start a fresh count of sign-in attempts with each try.
  // In development the web app's dev server is that one proxy, and on Vercel its edge is. Anywhere
  // else the answer is none until TRUST_PROXY says otherwise.
  trustProxy: env.TRUST_PROXY ?? (env.NODE_ENV === 'development' || vercel ? 1 : 0),
  /** Running as a Vercel function (see vercel.ts). */
  vercel,
} as const;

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

/** A setting left empty ("R2_BUCKET=") is a setting not given. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (typeof value === 'string' && value.trim() === '' ? undefined : value), schema.optional());

const parsed = z
  .object({
    // The built server is for production unless it is told otherwise: forgetting to say so
    // must not start it with development's open defaults.
    NODE_ENV: z.enum(['development', 'test', 'production']).default(built ? 'production' : 'development'),
    /** The port the API listens on. */
    API_PORT: z.coerce.number().int().positive().optional(),
    /**
     * The network address it listens on: 127.0.0.1 behind a proxy on the same machine (Caddy on a
     * VPS, docs/deploy-vps.md), so nothing reaches it except through the proxy. Unset, every address.
     */
    API_HOST: optional(z.string().trim().min(1)),
    /** What hosting platforms set. Honoured in production only: see `port` below. */
    PORT: z.coerce.number().int().positive().optional(),
    MONGODB_URI: z.string().min(1).optional(),
    MONGODB_DB: z.string().min(1).default('delta_hrms'),
    /** Comma-separated origins the browser app is served from. */
    WEB_ORIGIN: z.string().min(1).optional(),
    SESSION_DAYS: z.coerce.number().positive().default(30),
    /** How many proxies stand between the browser and this server. See `trustProxy` below. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).optional(),
    /**
     * When the web app is on Vercel and this server is the API alone (docs/deploy-vps.md): the
     * secret Vercel adds to every request it forwards here. With it, this server answers only
     * requests that carry it, and serves no web app of its own.
     */
    PROXY_SECRET: optional(z.string().trim().min(32, 'should be at least 32 characters long: docs/deploy-vps.md shows how to make one')),
    // Where photos and CVs are kept (plan.md D107). With these, in a private Cloudflare R2
    // bucket; without them, in MongoDB beside the records. See docs/deploy-vercel.md.
    R2_ACCOUNT_ID: optional(z.string().trim().regex(/^[0-9a-f]{32}$/i, 'should be the 32-character Account ID shown on the R2 page')),
    R2_ACCESS_KEY_ID: optional(z.string().trim().min(1)),
    R2_SECRET_ACCESS_KEY: optional(z.string().trim().min(1)),
    R2_BUCKET: optional(z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'should be the bucket’s name: 3 to 63 lowercase letters, digits and hyphens')),
    /**
     * Only for a bucket in a jurisdiction, such as the EU's (https://<account>.eu.r2.cloudflarestorage.com),
     * or an S3-compatible store on this machine for trying things out: plain http only there.
     */
    R2_ENDPOINT: optional(z.url().refine((address) => /^https:\/\//i.test(address) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(address), 'should start with https://')),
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

/** The R2 bucket photos and CVs go to, when it is set up. The key and secret are never printed. */
export interface R2Settings {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function r2Settings(): R2Settings | null {
  const given = (['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_ENDPOINT'] as const).filter((name) => env[name]);
  if (given.length === 0) return null;
  // Half a setup would send files nowhere: say what is missing (never a value) rather than guess.
  const missing: string[] = (['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const).filter((name) => !env[name]);
  if (!env.R2_ACCOUNT_ID && !env.R2_ENDPOINT) missing.unshift('R2_ACCOUNT_ID');
  if (missing.length > 0) throw new Error(`Photos and CVs go to R2 only with all of its settings: set ${missing.join(', ')} as well, or remove the R2 settings to keep them in MongoDB. See docs/deploy-vercel.md.`);
  return {
    endpoint: env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID!.toLowerCase()}.r2.cloudflarestorage.com`,
    bucket: env.R2_BUCKET!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
  };
}
const r2 = r2Settings();


export const config = {
  env: env.NODE_ENV,
  isProduction,
  isTest: env.NODE_ENV === 'test',
  // In production the API serves the web app too, so the platform's PORT is its port. In
  // development PORT belongs to whatever starts the web app (Vite, a preview tool), and the
  // API taking it would put both on one port: there it listens on API_PORT or 4200.
  port: env.API_PORT ?? (isProduction ? env.PORT : undefined) ?? 4200,
  /** The address to listen on, or null for all of them. */
  host: env.API_HOST ?? null,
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
  /** The secret a request must carry to be answered, when the web app's host forwards to this server; null otherwise. */
  proxySecret: env.PROXY_SECRET ?? null,
  /** Where photos and CVs go: an R2 bucket, or null for MongoDB (see storage.ts). */
  r2,
} as const;

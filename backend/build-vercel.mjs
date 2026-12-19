/*
 * Builds the HRMS for Vercel, in the shape Vercel deploys as it is (its Build Output API):
 *
 *   .vercel/output/static/              the built web app, served by Vercel's CDN
 *   .vercel/output/functions/api.func/  the API: one function, every package built into it
 *   .vercel/output/config.json          what goes where, and the headers on the web app's files
 *
 * With HRMS_API_URL set (https://api.your-company.com), the API is not built: it runs on a server
 * of its own (docs/deploy-vps.md), and Vercel forwards every request under /api to it, adding the
 * header that proves the request came through Vercel. Its value is the PROXY_SECRET setting,
 * which Vercel fills in as it forwards: it is not written into the output.
 *
 * `npm run build:vercel` (at the top of the repository) builds the web app first, then runs this.
 * Vercel runs that same command (vercel.json), and `vercel build` / `vercel deploy --prebuilt`
 * use what it leaves. `npm run vercel:local` serves the result on this machine to try it.
 *
 * Nothing secret goes into the output: settings come from the project's Environment Variables
 * when the function runs, not from a file, and this script prints no setting's value.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import helmet from 'helmet';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const OUT = here('../.vercel/output');
const WEB = here('../frontend/dist');
const FUNC = `${OUT}/functions/api.func`;
/** The Node.js version the function runs on. Vercel's names: nodejs22.x, nodejs24.x. */
const RUNTIME = process.env.HRMS_VERCEL_RUNTIME ?? 'nodejs22.x';

const fail = (message) => {
  console.error(`[vercel] ${message}`);
  process.exit(1);
};

/**
 * HRMS_API_URL as an origin, or null when it is not set. HTTPS only: plain http would carry the
 * secret header and everyone's records unencrypted. Plain http is let through for an address on
 * this machine, to rehearse with `npm run vercel:local`, and never on Vercel.
 */
function apiUrl(raw) {
  const given = raw?.trim();
  if (!given) return null;
  let url;
  try {
    url = new URL(given);
  } catch {
    fail('HRMS_API_URL is not a web address. It should look like https://api.your-company.com.');
  }
  const local = /^(localhost|127\.0\.0\.1)$/.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && process.env.VERCEL !== '1')) fail('HRMS_API_URL must start with https://.');
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== '')) fail('HRMS_API_URL should be the API server’s address alone, like https://api.your-company.com: no path after it.');
  return url.origin;
}
/** Where the API runs when it is not on Vercel, as an origin: "https://api.your-company.com". */
const API_URL = apiUrl(process.env.HRMS_API_URL);

if (!existsSync(`${WEB}/index.html`)) fail('The web app is not built. Run `npm run build:vercel` from the top of the repository.');

// On Vercel, a production deployment with no database would answer every request with an error:
// stop here instead, and say which setting is missing (never its value).
if (process.env.VERCEL === '1' && API_URL) {
  // The forwarded requests carry PROXY_SECRET, which Vercel reads from the project's settings.
  if (!process.env.PROXY_SECRET) {
    if (process.env.VERCEL_ENV === 'production') fail('PROXY_SECRET is not set for Production. Add the same value the API server has, in Settings → Environment Variables (see docs/deploy-vps.md).');
    console.warn(`[vercel] PROXY_SECRET is not set for ${process.env.VERCEL_ENV ?? 'this deployment'}: the API will refuse every request it forwards.`);
  }
} else if (process.env.VERCEL === '1') {
  const uri = process.env.MONGODB_URI ?? '';
  const environment = process.env.VERCEL_ENV ?? 'unknown';
  if (!uri) {
    if (environment === 'production') fail('MONGODB_URI is not set for Production. Add it in the project’s Settings → Environment Variables (see docs/deploy-vercel.md).');
    console.warn(`[vercel] MONGODB_URI is not set for ${environment}: this deployment’s API will answer 503 until it is.`);
  } else if (!/^mongodb(\+srv)?:\/\//.test(uri.trim())) {
    fail('MONGODB_URI must start with mongodb:// or mongodb+srv://.');
  }
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(API_URL ? OUT : FUNC, { recursive: true });

// 1. The web app's files, as Vite built them.
cpSync(WEB, `${OUT}/static`, { recursive: true });

// 2. The API, with every package built in, so the function needs no node_modules. Not when it runs elsewhere.
if (!API_URL) await build({
  entryPoints: [here('./src/vercel.ts')],
  outfile: `${FUNC}/index.mjs`,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // The MongoDB driver asks for these only if a feature that needs them is turned on (Kerberos,
  // client-side encryption, compression, AWS sign-in, ...). The HRMS uses none of them.
  external: ['kerberos', '@mongodb-js/zstd', '@aws-sdk/credential-providers', 'gcp-metadata', 'snappy', 'socks', 'aws4', 'mongodb-client-encryption'],
  // Some packages are CommonJS and call require(); an ES module has none until it is given one.
  banner: { js: "import { createRequire as __hrmsRequire } from 'node:module'; const require = __hrmsRequire(import.meta.url); process.setSourceMapsEnabled?.(true);" },
  // So an error in the logs names the line of the source, not of the built file.
  sourcemap: true,
  sourcesContent: false,
  // config.ts reads this: the built server is the production one.
  define: { __DELTA_BUILT__: 'true' },
  legalComments: 'none',
  logLevel: 'warning',
});
if (!API_URL) {
  writeFileSync(`${FUNC}/package.json`, `${JSON.stringify({ type: 'module' }, null, 2)}\n`);
  writeFileSync(
    `${FUNC}/.vc-config.json`,
    `${JSON.stringify({ runtime: RUNTIME, handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 30 }, null, 2)}\n`,
  );
}

// 3. The security headers the API sends (helmet, with the API's own options), for the web app's files too.
const headersModule = await build({ entryPoints: [here('./src/http/headers.ts')], bundle: false, write: false, format: 'esm', logLevel: 'warning' });
const { HELMET_OPTIONS, PROXY_SECRET_HEADER } = await import(`data:text/javascript;base64,${Buffer.from(headersModule.outputFiles[0].text).toString('base64')}`);
const securityHeaders = {};
helmet(HELMET_OPTIONS)(
  {},
  { setHeader: (name, value) => (securityHeaders[name] = String(value)), removeHeader: (name) => delete securityHeaders[name] },
  () => undefined,
);
if (!securityHeaders['Content-Security-Policy']) fail('Could not read the security headers from helmet.');

// 4. What goes where. Vercel reads the routes in order.
const theApi = API_URL
  ? [
      // Every address under /api goes to the API's own server, path and all. Vercel sets the
      // header on each request, replacing one a caller sent, so only Vercel can pass it.
      {
        src: '^/api(/.*)?$',
        dest: `${API_URL}/api$1`,
        transforms: [{ type: 'request.headers', op: 'set', target: { key: PROXY_SECRET_HEADER }, args: '$PROXY_SECRET', env: ['PROXY_SECRET'] }],
      },
    ]
  : [
      // Every address under /api is the API.
      { src: '^/api(?:/.*)?$', dest: '/api' },
    ];
const config = {
  version: 3,
  routes: [
    // The web app's files carry the same security headers as the API's answers.
    { src: '^/(?!api(?:/|$)).*$', headers: securityHeaders, continue: true },
    // Built files are named after their contents, so a name never changes meaning: cache for a year.
    { src: '^/assets/.+$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    // What the API answers is never kept by Vercel: it says no-store itself, and this asks
    // Vercel not to cache forwarded answers at all.
    ...(API_URL ? [{ src: '^/api(?:/.*)?$', headers: { 'x-vercel-enable-rewrite-caching': '0' }, continue: true }] : []),
    // A file that exists is served as it is.
    { handle: 'filesystem' },
    ...theApi,
    // A missing built file, or anything else that looks like a file, is a 404, never the app page.
    { src: '^/(?:assets/.*|.*\\.[a-zA-Z0-9]+)$', status: 404, headers: { 'Cache-Control': 'no-store' } },
    // Any other address is a page of the app, which finds its own way. Always asked for again,
    // so a new release is picked up on the next visit.
    { src: '^/.*$', dest: '/index.html', headers: { 'Cache-Control': 'no-cache' } },
  ],
};
writeFileSync(`${OUT}/config.json`, `${JSON.stringify(config, null, 2)}\n`);

console.log(
  API_URL
    ? `[vercel] Built .vercel/output: the web app (static) and config.json, which forwards /api to ${API_URL}.`
    : `[vercel] Built .vercel/output: the web app (static), the API (functions/api.func, ${RUNTIME}) and config.json.`,
);

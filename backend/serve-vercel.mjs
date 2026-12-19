/*
 * Serves what `npm run build:vercel` built (.vercel/output) on this machine, the way Vercel
 * would, to try a deployment before making it: the routes and headers of config.json, the web
 * app's files, and the API function. It plays Vercel's edge too: it sets the forwarded address
 * and protocol itself, and does not pass on what a caller claims.
 *
 * When the build forwards /api to the API's own server (HRMS_API_URL, docs/deploy-vps.md), it
 * forwards there too, adding the header with PROXY_SECRET from this shell or the --env file.
 *
 *   npm run vercel:local                      settings from this shell's environment
 *   npm run vercel:local -- --env <file>      settings from a file (MONGODB_URI, MONGODB_DB, ...)
 *   npm run vercel:local -- --port 4400       the port (4400 unless told)
 *
 * It is a rehearsal, not Vercel: it serves plain HTTP on this machine only.
 */
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const OUT = here('../.vercel/output');
const STATIC = join(OUT, 'static');
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1] : undefined;
};

if (!existsSync(join(OUT, 'config.json'))) {
  console.error('[vercel:local] Nothing built yet. Run `npm run build:vercel` first.');
  process.exit(1);
}

const port = Number(arg('--port') ?? 4400);
const envFile = arg('--env');
if (envFile) process.loadEnvFile(envFile);
// What Vercel tells a function about where it runs.
Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: process.env.VERCEL_ENV ?? 'development', VERCEL_URL: `localhost:${port}` });
const { routes } = JSON.parse(readFileSync(join(OUT, 'config.json'), 'utf8'));
const forwards = routes.some((route) => /^https?:\/\//.test(route.dest ?? ''));
const needed = forwards ? ['PROXY_SECRET'] : ['MONGODB_URI'];
const missing = needed.filter((name) => !process.env[name]);
if (missing.length > 0) console.warn(`[vercel:local] ${missing.join(', ')} is not set: the API will ${forwards ? 'refuse every request' : 'answer 503'}. Pass --env <file>.`);
const api = forwards ? null : (await import(pathToFileURL(join(OUT, 'functions/api.func/index.mjs')).href)).default;

/** Vercel's limit on a forwarded request: two minutes. */
const FORWARD_TIMEOUT_MS = 120_000;

/**
 * Forwards a request to the API's own server, as Vercel does for a route whose dest is a full
 * address: the path from the route, the query as it came, the body streamed, and the headers the
 * route's transforms set. A server that does not answer is a 502, as on Vercel.
 */
function forward(req, res, route, found, search, headers) {
  const target = new URL(route.dest.replace(/\$(\d)/g, (_, n) => found[Number(n)] ?? '') + search);
  const outgoing = { ...req.headers, host: target.host };
  for (const transform of route.transforms ?? []) {
    if (transform.type !== 'request.headers' || transform.op !== 'set') continue;
    outgoing[transform.target.key] = String(transform.args ?? '').replace(/\$([A-Z0-9_]+)/g, (whole, name) => ((transform.env ?? []).includes(name) ? (process.env[name] ?? '') : whole));
  }
  const upstream = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, { method: req.method, headers: outgoing, timeout: FORWARD_TIMEOUT_MS }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, { ...answer.headers, ...headers });
    answer.pipe(res);
  });
  const failed = () => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('502: ROUTER_EXTERNAL_TARGET_ERROR\n');
  };
  upstream.on('timeout', () => upstream.destroy(new Error('timeout')));
  upstream.on('error', failed);
  req.pipe(upstream);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

/** The static file an address names, if there is one: "/" is index.html. */
function fileFor(pathname) {
  const relative = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname)).replace(/^([/\\])+/, '');
  const file = join(STATIC, relative);
  if (!file.startsWith(STATIC)) return null;
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

function sendFile(res, file, headers, status = 200) {
  res.writeHead(status, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...headers });
  createReadStream(file).pipe(res);
}

createServer((req, res) => {
  // Vercel's edge sets these itself; a caller's own are thrown away.
  req.headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
  req.headers['x-real-ip'] = req.socket.remoteAddress ?? '';
  req.headers['x-forwarded-proto'] = 'http';
  req.headers['x-forwarded-host'] = req.headers.host ?? '';

  const { pathname, search } = new URL(req.url ?? '/', 'http://localhost');
  let headers = {};
  let afterFilesystem = false;
  for (const route of routes) {
    if (route.handle === 'filesystem') {
      const file = fileFor(pathname);
      if (file) return sendFile(res, file, headers);
      afterFilesystem = true;
      continue;
    }
    const found = new RegExp(route.src).exec(pathname);
    if (!found) continue;
    headers = { ...headers, ...route.headers };
    if (route.continue) continue;
    if (!afterFilesystem) continue;
    if (route.status) {
      res.writeHead(route.status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
      return res.end('404: NOT_FOUND\n');
    }
    if (/^https?:\/\//.test(route.dest ?? '')) return forward(req, res, route, found, search, headers);
    if (route.dest === '/api') {
      for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
      return void api(req, res);
    }
    const file = fileFor(route.dest);
    if (file) return sendFile(res, file, headers);
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404: NOT_FOUND\n');
}).listen(port, '127.0.0.1', () => {
  const target = routes.find((route) => /^https?:\/\//.test(route.dest ?? ''))?.dest.replace(/\/api\$1$/, '');
  console.log(`[vercel:local] Serving .vercel/output on http://localhost:${port}${target ? `, forwarding /api to ${target}` : ''}`);
});

/*
 * What differs between the server on a developer's machine and the one people's records live
 * on, kept as plain functions so each can be tested without starting anything.
 */

/**
 * The settings files a server reads, by how it was started. The first one that exists is the
 * one used. The server built by `npm run build` is the production one: it reads
 * `.env.production` when there is one, so a machine can hold both. Real environment variables
 * always win over a file. Tests read none: a developer's own file must not change what they check.
 */
export function envFilesFor(mode: { built: boolean; test: boolean }): string[] {
  if (mode.test) return [];
  return mode.built ? ['.env.production', '.env'] : ['.env'];
}

const MONGO_ADDRESS = /^mongodb(\+srv)?:\/\/(?:([^@/]*)@)?([^/?]+)/;

/**
 * What can be told from a MongoDB address without connecting: whether the driver can use it,
 * whether it names a user, and whether it points at this machine. The address may carry a
 * password, so nothing here returns or prints any part of it.
 */
export function readMongoAddress(uri: string): { valid: boolean; hasUser: boolean; local: boolean } {
  const found = MONGO_ADDRESS.exec(uri.trim());
  if (!found) return { valid: false, hasUser: false, local: false };
  const hosts = found[3]!.split(',').map((host) => host.replace(/:\d+$/, '').toLowerCase());
  return { valid: true, hasUser: Boolean(found[2]), local: hosts.every((host) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]') };
}

/**
 * Whether the driver will encrypt the connection: a mongodb+srv:// address does unless told not
 * to (Atlas gives this form); a mongodb:// address only when it says tls=true (or ssl=true).
 */
export function asksForTls(uri: string): boolean {
  const query = uri.trim().split('?')[1] ?? '';
  const options = new URLSearchParams(query);
  const said = [...options].find(([name]) => /^(tls|ssl)$/i.test(name))?.[1]?.toLowerCase();
  if (said !== undefined) return said === 'true';
  return /^mongodb\+srv:\/\//i.test(uri.trim());
}

/** A web address on this machine: "http://localhost:4300". */
const onThisMachine = (origin: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin);

export interface ProductionSettings {
  mongoUri: string;
  webOrigins: readonly string[];
  trustProxy: number;
  /** Set when the web app's host (Vercel) forwards to this server. */
  proxySecret?: string | null;
}

/**
 * What is worth a second look before real people's records go in, as sentences for the log.
 * Each is something the server can run with and should not go live with: none stops it from
 * starting, because a rehearsal on one's own machine is meant to trip some of them.
 */
export function productionWarnings(settings: ProductionSettings, facts: { leftoverSetupCode: boolean }): string[] {
  const warnings: string[] = [];
  const mongo = readMongoAddress(settings.mongoUri);
  if (!mongo.hasUser && !mongo.local) warnings.push('MONGODB_URI names no user. Turn on authentication in MongoDB and give this app a user of its own: a database that anyone can connect to holds everyone’s records.');
  if (mongo.valid && !mongo.local && !asksForTls(settings.mongoUri)) warnings.push('MONGODB_URI does not turn on TLS. Add tls=true to it, or use the mongodb+srv:// address the host gives: without it, everyone’s records and the database password cross the network unencrypted.');

  const local = settings.webOrigins.filter(onThisMachine);
  const plain = settings.webOrigins.filter((origin) => origin.toLowerCase().startsWith('http://') && !onThisMachine(origin));
  if (plain.length > 0) warnings.push(`WEB_ORIGIN is not https (${plain.join(', ')}). Browsers send the session cookie only over HTTPS, so nobody could stay signed in. Put the server behind HTTPS.`);
  if (local.length > 0) warnings.push(`WEB_ORIGIN is on this machine (${local.join(', ')}). That is right for a rehearsal. Set the real address before going live.`);
  if (settings.proxySecret && settings.trustProxy < 2) {
    warnings.push('TRUST_PROXY is below 2. Behind Vercel and the HTTPS proxy on this server (Caddy), set it to 2; with less, every visitor appears to come from Vercel’s address and shares one count of sign-in attempts.');
  } else if (settings.trustProxy === 0 && settings.webOrigins.some((origin) => origin.toLowerCase().startsWith('https://'))) {
    warnings.push('TRUST_PROXY is not set. Behind the proxy that provides HTTPS, set it to the number of proxies (usually 1); without it every visitor appears to come from the proxy’s address.');
  }
  if (facts.leftoverSetupCode) warnings.push('SETUP_CODE is set, and nothing uses it any more: the first Admin is created with npm run create-admin. Remove it from the settings.');
  return warnings;
}

/**
 * Why the seed script must not wipe this database, or null when it may. `--reset` and `--wipe`
 * drop the whole database: on another machine that may be the live one (its address pulled from
 * the host's settings to try something, say), so there it takes `--remote` as well.
 */
export function wipeRefusal(argv: readonly string[], mongoUri: string): string | null {
  const wipes = argv.includes('--reset') || argv.includes('--wipe');
  if (!wipes || readMongoAddress(mongoUri).local || argv.includes('--remote')) return null;
  return '--reset and --wipe delete the whole database, and MONGODB_URI points at another machine, which may be the live one. If you mean that database, add --remote.';
}

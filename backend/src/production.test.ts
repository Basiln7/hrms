/*
 * The settings a production server runs on: which file it reads, what it can tell from a
 * MongoDB address without connecting, and what it warns about before going live.
 */
import { describe, expect, it } from 'vitest';
import { asksForTls, envFilesFor, productionWarnings, readMongoAddress, wipeRefusal, type ProductionSettings } from './production';

describe('which settings file is read', () => {
  it('is .env in development, and .env.production first for the built server', () => {
    expect(envFilesFor({ built: false, test: false })).toEqual(['.env']);
    expect(envFilesFor({ built: true, test: false })).toEqual(['.env.production', '.env']);
  });

  it('is none under test: a developer’s own file must not change what the tests check', () => {
    expect(envFilesFor({ built: false, test: true })).toEqual([]);
    expect(envFilesFor({ built: true, test: true })).toEqual([]);
  });
});

describe('a MongoDB address, read without connecting', () => {
  it('knows the two forms the driver takes, and nothing else', () => {
    expect(readMongoAddress('mongodb://127.0.0.1:27017').valid).toBe(true);
    expect(readMongoAddress('mongodb+srv://app:secret@cluster0.example.mongodb.net/?retryWrites=true').valid).toBe(true);
    for (const wrong of ['', '127.0.0.1:27017', 'http://127.0.0.1:27017', 'postgres://db/hrms', 'mongodb:/missing-a-slash']) expect(readMongoAddress(wrong).valid, wrong).toBe(false);
  });

  it('sees whether it names a user, also among several hosts', () => {
    expect(readMongoAddress('mongodb://127.0.0.1:27017')).toEqual({ valid: true, hasUser: false, local: true });
    expect(readMongoAddress('mongodb://hrms:p%40ss@db.internal:27017/delta_hrms?authSource=admin')).toEqual({ valid: true, hasUser: true, local: false });
    expect(readMongoAddress('mongodb://a.example:27017,b.example:27017/?replicaSet=rs0')).toEqual({ valid: true, hasUser: false, local: false });
    expect(readMongoAddress('mongodb://localhost:27017,127.0.0.1:27018')).toMatchObject({ hasUser: false, local: true });
    // An "@" further along, in the options, is not a user.
    expect(readMongoAddress('mongodb://db.internal/hrms?appName=me@work').hasUser).toBe(false);
  });
});

describe('whether a MongoDB address encrypts the connection', () => {
  it('is on for mongodb+srv:// unless switched off, and off for mongodb:// unless switched on', () => {
    expect(asksForTls('mongodb+srv://app:secret@cluster0.example.mongodb.net/?retryWrites=true&w=majority')).toBe(true);
    expect(asksForTls('mongodb+srv://app:secret@cluster0.example.mongodb.net/?tls=false')).toBe(false);
    expect(asksForTls('mongodb://app:secret@db.internal:27017/hrms')).toBe(false);
    expect(asksForTls('mongodb://app:secret@db.internal:27017/hrms?authSource=admin&tls=true')).toBe(true);
    expect(asksForTls('mongodb://app:secret@db.internal:27017/hrms?ssl=TRUE')).toBe(true);
  });
});

describe('what a production server warns about', () => {
  const live: ProductionSettings = { mongoUri: 'mongodb+srv://hrms:secret@cluster0.example.mongodb.net', webOrigins: ['https://hrms.example.com'], trustProxy: 1 };
  const warn = (change: Partial<ProductionSettings>, leftoverSetupCode = false) => productionWarnings({ ...live, ...change }, { leftoverSetupCode });

  it('says nothing when everything is as it should be', () => {
    expect(warn({})).toEqual([]);
  });

  it('a database with no user, unless it is on this machine', () => {
    expect(warn({ mongoUri: 'mongodb://db.internal:27017/?tls=true' })).toEqual([expect.stringMatching(/^MONGODB_URI names no user\./)]);
    expect(warn({ mongoUri: 'mongodb://127.0.0.1:27017' })).toEqual([]);
  });

  it('a database reached without TLS, unless it is on this machine', () => {
    expect(warn({ mongoUri: 'mongodb://hrms:secret@db.internal:27017/delta_hrms' })).toEqual([expect.stringMatching(/^MONGODB_URI does not turn on TLS\./)]);
    expect(warn({ mongoUri: 'mongodb+srv://hrms:secret@cluster0.example.mongodb.net/?tls=false' })).toEqual([expect.stringMatching(/^MONGODB_URI does not turn on TLS\./)]);
    expect(warn({ mongoUri: 'mongodb://hrms:secret@db.internal:27017/delta_hrms?authSource=admin&tls=true' })).toEqual([]);
    expect(warn({ mongoUri: 'mongodb://127.0.0.1:27017' })).toEqual([]);
  });

  it('never repeats the address, which may carry a password', () => {
    const all = productionWarnings({ mongoUri: 'mongodb://db.internal:27017/?password=hunter2', webOrigins: ['http://hrms.example.com'], trustProxy: 0 }, { leftoverSetupCode: true });
    expect(all.join(' ')).not.toMatch(/hunter2|db\.internal/);
  });

  it('an address that is not https, where the session cookie would not be sent', () => {
    expect(warn({ webOrigins: ['http://hrms.example.com'] })).toEqual([expect.stringMatching(/^WEB_ORIGIN is not https \(http:\/\/hrms\.example\.com\)\./)]);
  });

  it('an address on this machine: right for a rehearsal, not for going live', () => {
    expect(warn({ webOrigins: ['http://localhost:4300'], trustProxy: 0 })).toEqual([expect.stringMatching(/^WEB_ORIGIN is on this machine \(http:\/\/localhost:4300\)\./)]);
  });

  it('https with no proxy named: every visitor would appear to come from the proxy', () => {
    expect(warn({ trustProxy: 0 })).toEqual([expect.stringMatching(/^TRUST_PROXY is not set\./)]);
  });

  it('behind Vercel and Caddy, fewer than two proxies: every visitor would share Vercel’s address', () => {
    const forwarded = { proxySecret: 'x'.repeat(40) };
    expect(warn({ ...forwarded, trustProxy: 1 })).toEqual([expect.stringMatching(/^TRUST_PROXY is below 2. Behind Vercel and the HTTPS proxy on this server \(Caddy\), set it to 2/)]);
    expect(warn({ ...forwarded, trustProxy: 0 })).toEqual([expect.stringMatching(/^TRUST_PROXY is below 2./)]);
    expect(warn({ ...forwarded, trustProxy: 2 })).toEqual([]);
    // The secret is never repeated.
    expect(warn({ ...forwarded, trustProxy: 1 }).join(' ')).not.toContain('xxxx');
  });

  it('a setup code left over from when there was a setup page, which nothing uses now', () => {
    expect(warn({}, true)).toEqual([expect.stringMatching(/^SETUP_CODE is set, and nothing uses it any more/)]);
  });
});

describe('the seed script wiping a database', () => {
  const remote = 'mongodb+srv://hrms:secret@cluster0.example.mongodb.net';
  it('may wipe one on this machine', () => {
    expect(wipeRefusal(['--reset'], 'mongodb://127.0.0.1:27017')).toBeNull();
    expect(wipeRefusal(['--wipe'], 'mongodb://localhost:27017')).toBeNull();
  });

  it('wipes one on another machine only when told --remote, and never names it', () => {
    expect(wipeRefusal(['--reset'], remote)).toMatch(/add --remote/);
    expect(wipeRefusal(['--wipe'], remote)).toMatch(/add --remote/);
    expect(wipeRefusal(['--reset'], remote)).not.toMatch(/secret|cluster0/);
    expect(wipeRefusal(['--reset', '--remote'], remote)).toBeNull();
  });

  it('only fills an empty one without asking, which never deletes anything', () => {
    expect(wipeRefusal([], remote)).toBeNull();
    expect(wipeRefusal(['--history'], remote)).toBeNull();
  });
});

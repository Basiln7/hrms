/*
 * The settings a production server runs on: which file it reads, what it can tell from a
 * MongoDB address without connecting, and what it warns about before going live.
 */
import { describe, expect, it } from 'vitest';
import { envFilesFor, productionWarnings, readMongoAddress, type ProductionSettings } from './production';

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

describe('what a production server warns about', () => {
  const live: ProductionSettings = { mongoUri: 'mongodb+srv://hrms:secret@cluster0.example.mongodb.net', webOrigins: ['https://hrms.example.com'], trustProxy: 1, setupCode: null };
  const warn = (change: Partial<ProductionSettings>, hasPeople = true) => productionWarnings({ ...live, ...change }, { hasPeople });

  it('says nothing when everything is as it should be', () => {
    expect(warn({})).toEqual([]);
    // A setup code is expected while nobody exists yet.
    expect(warn({ setupCode: 'a-long-random-setup-code' }, false)).toEqual([]);
  });

  it('a database with no user, unless it is on this machine', () => {
    expect(warn({ mongoUri: 'mongodb://db.internal:27017' })).toEqual([expect.stringMatching(/^MONGODB_URI names no user\./)]);
    expect(warn({ mongoUri: 'mongodb://127.0.0.1:27017' })).toEqual([]);
  });

  it('never repeats the address, which may carry a password', () => {
    const all = productionWarnings({ mongoUri: 'mongodb://db.internal:27017/?password=hunter2', webOrigins: ['http://hrms.example.com'], trustProxy: 0, setupCode: 'a-long-random-setup-code' }, { hasPeople: true });
    expect(all.join(' ')).not.toMatch(/hunter2|db\.internal|a-long-random-setup-code/);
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

  it('a setup code left in place after setup is done', () => {
    expect(warn({ setupCode: 'a-long-random-setup-code' })).toEqual([expect.stringMatching(/^SETUP_CODE is still set/)]);
  });
});

/*
 * Photos and CVs kept in an R2 bucket (D107), end to end against a real MongoDB: where the bytes
 * go, that MongoDB keeps only what they are, that replaced and removed files leave the bucket,
 * that a file is sent only if its bytes are still the ones uploaded, what happens when the bucket
 * is down, and `npm run files-to-r2` moving files kept in MongoDB, run as a real command.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentsPayload } from '@delta-hrms/shared';
import type { ObjectStore } from './storage';
import { startFakeS3, type FakeS3 } from './testS3';
import { as, baseUrl, boot, Client, emailOf, idOf, mod, MONGO_URI, reachable, resetToSample, shutdown } from './testkit';

const NOW = '2026-12-18T05:00:00.000Z';
let storage: typeof import('./storage');
let dbName = '';

/** A bucket in memory that can be made to fail. */
function memoryBucket() {
  const objects = new Map<string, { bytes: Buffer; contentType: string }>();
  const state = { down: false };
  const check = () => {
    if (state.down) throw new storage.FileStoreUnavailable(new Error('down'));
  };
  const store: ObjectStore = {
    description: 'a test bucket',
    put: async (key, bytes, contentType) => {
      check();
      objects.set(key, { bytes: Buffer.from(bytes), contentType });
    },
    get: async (key) => {
      check();
      return objects.get(key)?.bytes ?? null;
    },
    delete: async (key) => {
      check();
      objects.delete(key);
    },
  };
  return { store, objects, state, keysOf: (id: string, kind: string) => [...objects.keys()].filter((key) => key.startsWith(`employees/${id}/${kind}/`)) };
}

let bucket: ReturnType<typeof memoryBucket>;

beforeAll(async () => {
  await boot('files_r2');
  if (!reachable) return;
  mod.clock.setTestNow(NOW);
  await resetToSample();
  storage = await import('./storage');
  dbName = (await import('./config')).config.dbName;
  bucket = memoryBucket();
  storage.useObjectStore(bucket.store);
});
afterAll(shutdown);

const pdf = (text: string) => Buffer.from(`%PDF-1.7\n${text}\n%%EOF\n`);
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A real 32 × 32 JPEG header is all the API reads of a picture. */
function jpeg(shade: number) {
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x20, 0x00, 0x20, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(64, shade), Buffer.from([0xff, 0xd9])]);
}

async function put(client: Client, path: string, bytes: Buffer, type: string, name?: string) {
  const response = await fetch(baseUrl() + path, { method: 'PUT', headers: { 'Content-Type': type, cookie: client.cookie, ...(name ? { 'X-File-Name': encodeURIComponent(name) } : {}) }, body: bytes });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

async function fetchFile(client: Client, path: string) {
  const response = await fetch(baseUrl() + path, { headers: { cookie: client.cookie } });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { status: response.status, bytes, error: response.ok ? null : (JSON.parse(bytes.toString()) as { error: string }).error };
}

const recordOf = (id: string, kind: 'photo' | 'cv') => mod.db().employeeFiles.findOne({ _id: `${id}|${kind}` });

describe.skipIf(!reachable)('files in an R2 bucket', () => {
  it('a CV goes to the bucket; MongoDB keeps what it is and where, not the bytes', async () => {
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    const cv = pdf('Arjun Das, Sales Executive');
    expect((await put(hr, `/employees/${arjun}/cv`, cv, 'application/pdf', 'Arjun CV.pdf')).status).toBe(200);

    const record = (await recordOf(arjun, 'cv'))!;
    expect(record.data).toBeUndefined();
    expect(record.objectKey).toBe(`employees/${arjun}/cv/${record.version}`);
    expect(record.sha256).toBe(sha256(cv));
    expect(bucket.objects.get(record.objectKey!)).toEqual({ bytes: cv, contentType: 'application/pdf' });

    // Downloaded through the API as before, by those allowed, and never with the bucket's key.
    expect((await fetchFile(hr, `/employees/${arjun}/cv`)).bytes.equals(cv)).toBe(true);
    expect((await fetchFile(await as('Employee'), `/employees/${arjun}/cv`)).bytes.equals(cv)).toBe(true);
    expect((await fetchFile(await as('Manager'), `/employees/${arjun}/cv`)).status).toBe(403);
    const documents = await hr.get<DocumentsPayload>(`/employees/${arjun}/documents`);
    expect(JSON.stringify(documents.body)).not.toMatch(/objectKey|employees\//);
  });

  it('a replaced file leaves the bucket, and so does a removed one', async () => {
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    expect((await put(hr, `/employees/${arjun}/photo`, jpeg(0x11), 'image/jpeg')).status).toBe(200);
    const first = bucket.keysOf(arjun, 'photo');
    expect(first).toHaveLength(1);
    expect((await put(hr, `/employees/${arjun}/photo`, jpeg(0x22), 'image/jpeg')).status).toBe(200);
    const second = bucket.keysOf(arjun, 'photo');
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    expect((await fetchFile(hr, `/employees/${arjun}/photo`)).bytes.equals(jpeg(0x22))).toBe(true);

    expect((await hr.delete(`/employees/${arjun}/photo`)).status).toBe(204);
    expect(bucket.keysOf(arjun, 'photo')).toHaveLength(0);
    expect((await put(hr, `/employees/${arjun}/cv`, pdf('another'), 'application/pdf')).status).toBe(200);
    expect((await hr.delete(`/employees/${arjun}/cv`)).status).toBe(204);
    expect(bucket.keysOf(arjun, 'cv')).toHaveLength(0);
  });

  it('two uploads at once leave one file in the bucket: the one the record names', async () => {
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    const answers = await Promise.all([1, 2, 3].map((n) => put(hr, `/employees/${arjun}/cv`, pdf(`version ${n}`), 'application/pdf')));
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200]);
    const record = (await recordOf(arjun, 'cv'))!;
    expect(bucket.keysOf(arjun, 'cv')).toEqual([record.objectKey]);
  });

  it('a file whose bytes changed in the bucket, or went missing, is not sent', async () => {
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    const record = (await recordOf(arjun, 'cv'))!;
    const kept = bucket.objects.get(record.objectKey!)!;
    const downloadsBefore = await mod.db().audit.countDocuments({ action: 'employee.cv.downloaded' });

    bucket.objects.set(record.objectKey!, { ...kept, bytes: pdf('not what HR uploaded') });
    expect(await fetchFile(hr, `/employees/${arjun}/cv`)).toMatchObject({ status: 500, error: 'That file is not the one that was uploaded, so it was not sent. Upload it again.' });
    bucket.objects.delete(record.objectKey!);
    expect(await fetchFile(hr, `/employees/${arjun}/cv`)).toMatchObject({ status: 404, error: 'That file is missing. Upload it again.' });
    // Nothing was handed over, so nothing is logged as downloaded.
    expect(await mod.db().audit.countDocuments({ action: 'employee.cv.downloaded' })).toBe(downloadsBefore);
    bucket.objects.set(record.objectKey!, kept);
  });

  it('when the bucket is down, an upload changes nothing, and a removal still removes', async () => {
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    const before = (await recordOf(arjun, 'cv'))!;
    bucket.state.down = true;
    expect(await put(hr, `/employees/${arjun}/cv`, pdf('new'), 'application/pdf')).toMatchObject({ status: 503, body: { error: 'Files cannot be reached right now. Please try again in a minute.' } });
    expect((await recordOf(arjun, 'cv'))!.version).toBe(before.version);
    expect((await fetchFile(hr, `/employees/${arjun}/cv`)).status).toBe(503);

    // The person asked for it gone: the record goes now, and the bucket's copy is listed to delete later.
    expect((await hr.delete(`/employees/${arjun}/cv`)).status).toBe(204);
    expect(await recordOf(arjun, 'cv')).toBeNull();
    expect(await mod.db().fileLeftovers.findOne({ _id: before.objectKey! })).not.toBeNull();
    bucket.state.down = false;
  });

  it('files kept in MongoDB before R2 was set up are still read, and a new one goes to the bucket', async () => {
    const hr = await as('HR');
    const person = await idOf(emailOf.Manager);
    storage.useObjectStore(null);
    const old = pdf('kept in MongoDB');
    expect((await put(hr, `/employees/${person}/cv`, old, 'application/pdf')).status).toBe(200);
    expect((await recordOf(person, 'cv'))!.data).toBeDefined();

    storage.useObjectStore(bucket.store);
    expect((await fetchFile(hr, `/employees/${person}/cv`)).bytes.equals(old)).toBe(true);
    expect((await put(hr, `/employees/${person}/cv`, pdf('now in the bucket'), 'application/pdf')).status).toBe(200);
    const record = (await recordOf(person, 'cv'))!;
    expect(record.data).toBeUndefined();
    expect(record.objectKey).toBeDefined();

    // A server without R2 cannot read it, and says so rather than pretending there is none.
    storage.useObjectStore(null);
    expect(await fetchFile(hr, `/employees/${person}/cv`)).toMatchObject({ status: 503, error: 'This file is kept in file storage that this server is not set up to reach.' });
    storage.useObjectStore(bucket.store);
  });
});

/* ---------- npm run files-to-r2 ---------- */

/** Runs the command as someone would, with the given settings, against this test's database. */
function filesToR2(s3: FakeS3) {
  const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test', MONGODB_URI: MONGO_URI, MONGODB_DB: dbName, R2_ENDPOINT: s3.url, R2_BUCKET: 'anyitems-hrms-files', R2_ACCESS_KEY_ID: 'key-id', R2_SECRET_ACCESS_KEY: 'not-a-real-secret' };
  delete env.R2_ACCOUNT_ID;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli/filesToR2.ts'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env });
  let out = '';
  child.stdout.on('data', (chunk) => (out += chunk));
  child.stderr.on('data', (chunk) => (out += chunk));
  return new Promise<{ code: number | null; out: string }>((done) => child.on('close', (code) => done({ code, out })));
}

describe.skipIf(!reachable)('npm run files-to-r2', () => {
  it('moves what MongoDB holds into the bucket, deletes leftovers, and can be run again', async () => {
    const s3 = await startFakeS3('anyitems-hrms-files');
    try {
      const hr = await as('HR');
      const arjun = await idOf(emailOf.Employee);
      // Two files kept in MongoDB, and one leftover the bucket still holds.
      storage.useObjectStore(null);
      const cv = pdf('moved across');
      const photo = jpeg(0x33);
      expect((await put(hr, `/employees/${arjun}/cv`, cv, 'application/pdf', 'Arjun.pdf')).status).toBe(200);
      expect((await put(hr, `/employees/${arjun}/photo`, photo, 'image/jpeg')).status).toBe(200);
      const inMongo = await mod.db().employeeFiles.countDocuments({ data: { $exists: true } });
      await mod.db().fileLeftovers.deleteMany({});
      await mod.db().fileLeftovers.insertOne({ _id: 'employees/emp_gone/cv/fil_old', at: NOW });
      s3.objects.set('employees/emp_gone/cv/fil_old', { bytes: pdf('old'), contentType: 'application/pdf' });

      const first = await filesToR2(s3);
      expect(first.code, first.out).toBe(0);
      expect(first.out).toContain(`Moved ${inMongo} files`);
      expect(first.out).toContain('Deleted 1 old file from the bucket');
      expect(first.out).toContain('Every photo and CV is in the bucket now.');
      expect(first.out).not.toContain('not-a-real-secret');

      const record = (await recordOf(arjun, 'cv'))!;
      expect(record.data).toBeUndefined();
      expect(s3.objects.get(record.objectKey!)?.bytes.equals(cv)).toBe(true);
      expect(s3.objects.has('employees/emp_gone/cv/fil_old')).toBe(false);
      expect(await mod.db().fileLeftovers.countDocuments()).toBe(0);

      // The API now reads them from that bucket.
      storage.useObjectStore(storage.r2Store({ endpoint: s3.url, bucket: 'anyitems-hrms-files', accessKeyId: 'key-id', secretAccessKey: 'not-a-real-secret' }));
      expect((await fetchFile(hr, `/employees/${arjun}/cv`)).bytes.equals(cv)).toBe(true);
      expect((await fetchFile(hr, `/employees/${arjun}/photo`)).bytes.equals(photo)).toBe(true);

      const again = await filesToR2(s3);
      expect(again.code, again.out).toBe(0);
      expect(again.out).toContain('Moved 0 files');
    } finally {
      storage.useObjectStore(bucket.store);
      await s3.close();
    }
  }, 60_000);

  it('refuses to start without R2 set up', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli/filesToR2.ts'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('R2_'))), NODE_ENV: 'test', MONGODB_URI: MONGO_URI, MONGODB_DB: dbName },
    });
    let out = '';
    child.stderr.on('data', (chunk) => (out += chunk));
    const code = await new Promise((done) => child.on('close', done));
    expect(code).toBe(1);
    expect(out).toContain('R2 is not set up');
  }, 60_000);
});

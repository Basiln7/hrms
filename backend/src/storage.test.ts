/*
 * The R2 settings, and what the real S3 client sends to a bucket: checked against a stand-in
 * bucket on this machine (testS3.ts), since tests do not reach Cloudflare.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { r2Store, FileStoreUnavailable } from './storage';
import { startFakeS3, type FakeS3 } from './testS3';

/* ---------- The settings ---------- */

const R2_NAMES = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_ENDPOINT'];
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const SECRET = 'a-secret-that-must-never-be-printed-0123456789';

/** The configuration as the server would read it with these settings. */
async function configWith(settings: Record<string, string>) {
  const before = { ...process.env };
  for (const name of R2_NAMES) delete process.env[name];
  Object.assign(process.env, settings);
  vi.resetModules();
  try {
    return (await import('./config')).config;
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  }
}

const all = { R2_ACCOUNT_ID: ACCOUNT, R2_ACCESS_KEY_ID: 'key-id', R2_SECRET_ACCESS_KEY: SECRET, R2_BUCKET: 'anyitems-hrms-files' };

describe('the R2 settings', () => {
  it('are optional: without them, files stay in MongoDB', async () => {
    expect((await configWith({})).r2).toBeNull();
    // Left empty, as in a copied example file, counts as not set.
    expect((await configWith({ R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: ' ', R2_SECRET_ACCESS_KEY: '', R2_BUCKET: '' })).r2).toBeNull();
  });

  it('point at the account’s R2 address when all four are set', async () => {
    expect((await configWith(all)).r2).toEqual({ endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`, bucket: 'anyitems-hrms-files', accessKeyId: 'key-id', secretAccessKey: SECRET });
    // A bucket in a jurisdiction is reached at its own address, which then replaces the account.
    const eu = { R2_ACCESS_KEY_ID: 'key-id', R2_SECRET_ACCESS_KEY: SECRET, R2_BUCKET: 'anyitems-hrms-files', R2_ENDPOINT: `https://${ACCOUNT}.eu.r2.cloudflarestorage.com` };
    expect((await configWith(eu)).r2?.endpoint).toBe(`https://${ACCOUNT}.eu.r2.cloudflarestorage.com`);
  });

  it('stop the server when only some are set, naming what is missing and never a value', async () => {
    const partial = configWith({ R2_ACCOUNT_ID: ACCOUNT, R2_SECRET_ACCESS_KEY: SECRET });
    await expect(partial).rejects.toThrow(/set R2_ACCESS_KEY_ID, R2_BUCKET as well/);
    await expect(partial).rejects.not.toThrow(SECRET);
    await expect(configWith({ R2_ACCESS_KEY_ID: 'key-id', R2_SECRET_ACCESS_KEY: SECRET, R2_BUCKET: 'files' })).rejects.toThrow(/set R2_ACCOUNT_ID as well/);
  });

  it('refuse what cannot be right, again without printing it', async () => {
    const wrongAccount = configWith({ ...all, R2_ACCOUNT_ID: 'my-account' });
    await expect(wrongAccount).rejects.toThrow(/R2_ACCOUNT_ID \(should be the 32-character Account ID/);
    await expect(wrongAccount).rejects.not.toThrow('my-account');
    await expect(configWith({ ...all, R2_BUCKET: 'Any_Items' })).rejects.toThrow(/R2_BUCKET/);
    // Plain http only to this machine: anywhere else the key's signatures and the files would cross the network in the clear.
    await expect(configWith({ ...all, R2_ENDPOINT: 'http://files.example.com' })).rejects.toThrow(/R2_ENDPOINT \(should start with https/);
    expect((await configWith({ ...all, R2_ENDPOINT: 'http://127.0.0.1:9000' })).r2?.endpoint).toBe('http://127.0.0.1:9000');
  });
});

/* ---------- Talking to a bucket ---------- */

describe('an R2 bucket', () => {
  let s3: FakeS3;
  let bucket: ReturnType<typeof r2Store>;
  beforeAll(async () => {
    s3 = await startFakeS3('anyitems-hrms-files');
    bucket = r2Store({ endpoint: s3.url, bucket: 'anyitems-hrms-files', accessKeyId: 'key-id', secretAccessKey: SECRET });
  });
  afterAll(() => s3.close());

  it('is sent a file to keep, signed with the key, the bucket in the path', async () => {
    const bytes = Buffer.from('%PDF-1.7 a CV');
    await bucket.put('employees/emp_1/cv/fil_1', bytes, 'application/pdf');
    const sent = s3.requests.at(-1)!;
    expect(sent.method).toBe('PUT');
    expect(sent.path).toBe('/anyitems-hrms-files/employees/emp_1/cv/fil_1');
    expect(sent.body.equals(bytes)).toBe(true);
    expect(sent.headers['content-type']).toBe('application/pdf');
    expect(sent.headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=key-id\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=.*, Signature=[0-9a-f]{64}$/);
    expect(s3.objects.get('employees/emp_1/cv/fil_1')?.bytes.equals(bytes)).toBe(true);
  });

  it('gives a file back, says when there is none, and deletes one', async () => {
    expect((await bucket.get('employees/emp_1/cv/fil_1'))?.toString()).toBe('%PDF-1.7 a CV');
    expect(await bucket.get('employees/emp_1/cv/nothing-here')).toBeNull();
    await bucket.delete('employees/emp_1/cv/fil_1');
    expect(s3.requests.at(-1)!.method).toBe('DELETE');
    expect(s3.objects.has('employees/emp_1/cv/fil_1')).toBe(false);
    // Deleting what is already gone is not an error.
    await expect(bucket.delete('employees/emp_1/cv/fil_1')).resolves.toBeUndefined();
  });

  it('is asked again after a passing error', async () => {
    s3.failNext = 2;
    await bucket.put('employees/emp_2/photo/fil_2', Buffer.from('picture'), 'image/jpeg');
    expect(s3.objects.has('employees/emp_2/photo/fil_2')).toBe(true);
  });

  it('that keeps failing, or cannot be reached, is a 503 with a plain sentence; the log says what kind, never the secret', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    s3.failNext = 10;
    const failure = await bucket.put('employees/emp_3/cv/fil_3', Buffer.from('x'), 'application/pdf').catch((error: unknown) => error);
    s3.failNext = 0;
    expect(failure).toBeInstanceOf(FileStoreUnavailable);
    expect(failure).toMatchObject({ status: 503, message: 'Files cannot be reached right now. Please try again in a minute.' });

    const nowhere = r2Store({ endpoint: 'http://127.0.0.1:9', bucket: 'anyitems-hrms-files', accessKeyId: 'key-id', secretAccessKey: SECRET });
    await expect(nowhere.get('employees/emp_3/cv/fil_3')).rejects.toBeInstanceOf(FileStoreUnavailable);

    const lines = logged.mock.calls.map((call) => call.join(' '));
    expect(lines[0]).toMatch(/^\[files\] The R2 bucket "anyitems-hrms-files" did not answer as expected: .*HTTP 500/);
    expect(lines.join('\n')).not.toContain(SECRET);
    logged.mockRestore();
  });

  it('never has the secret sent to it', () => {
    expect(s3.requests.length).toBeGreaterThan(5);
    for (const request of s3.requests) expect(JSON.stringify([request.path, request.query, request.headers])).not.toContain(SECRET);
  });
});

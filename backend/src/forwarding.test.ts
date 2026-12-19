/*
 * The API on a server of its own, with the web app on Vercel (docs/deploy-vps.md): Vercel adds
 * PROXY_SECRET to every request it forwards, and the API answers nothing else but its health.
 * Behind Vercel and Caddy (TRUST_PROXY=2), the visitor's own address is the one sign-in
 * attempts are counted under.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ErrorPayload } from '@delta-hrms/shared';
import { baseUrl, boot, Client, emailOf, everythingAnswered, mod, reachable, resetToSample, shutdown } from './testkit';

const SECRET = 'test-proxy-secret-0123456789-abcdefghijklmnop';
const HEADER = 'x-hrms-proxy-secret';
const forwarded = { [HEADER]: SECRET };

beforeAll(async () => {
  Object.assign(process.env, { PROXY_SECRET: SECRET, TRUST_PROXY: '2' });
  await boot('forwarding');
  if (!reachable) return;
  await resetToSample();
});
afterAll(async () => {
  await shutdown();
  delete process.env.PROXY_SECRET;
  delete process.env.TRUST_PROXY;
});

const password = () => mod.seed.DEMO_PASSWORD;
const raw = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) => fetch(baseUrl() + path, { ...init, headers });

describe.skipIf(!reachable)('an API that answers only what the web app’s host forwards', () => {
  it('refuses a request that did not come through it, before anything else is read', async () => {
    const tries: Record<string, string>[] = [{}, { [HEADER]: '' }, { [HEADER]: 'wrong' }, { [HEADER]: SECRET.slice(0, -1) }, { [HEADER]: `${SECRET}x` }];
    for (const headers of tries) {
      const answer = await raw('/me', headers);
      expect(answer.status).toBe(403);
      const body = (await answer.json()) as ErrorPayload;
      expect(body).toMatchObject({ error: 'This API answers only through the HRMS’s web address.', code: 'not_forwarded' });
      expect(answer.headers.get('cache-control')).toBe('no-store');
    }
    // A sign-in from outside is not even counted.
    const outside = new Client();
    expect((await outside.post('/auth/login', { email: emailOf.HR, password: 'wrong' })).status).toBe(403);
    expect(await mod.db().loginAttempts.countDocuments()).toBe(0);
  });

  it('keeps the health check open: it says nothing private, and a monitor has no secret', async () => {
    const answer = await raw('/health');
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ ok: true, database: 'connected' });
  });

  it('answers a forwarded request as always: signing in, the session, a change', async () => {
    const client = new Client();
    expect((await client.post('/auth/login', { email: emailOf.HR, password: password() }, forwarded)).status).toBe(204);
    expect((await client.get<{ employee: { email: string } }>('/me', forwarded)).body.employee.email).toBe(emailOf.HR);
    // The session alone is not enough from outside.
    expect((await client.get('/me')).status).toBe(403);
    // A change from the web app's own address passes the same-site check as it always did.
    expect((await client.patch('/me/profile', { phone: '+91 98450 11111' }, { ...forwarded, origin: 'http://localhost:5174' })).status).toBe(204);
    // From another site it is refused, forwarded or not.
    expect((await client.patch('/me/profile', { phone: '+91 98450 22222' }, { ...forwarded, origin: 'https://elsewhere.example' })).status).toBe(403);
  });

  it('counts sign-in attempts under the visitor’s address, not Vercel’s or Caddy’s', async () => {
    await mod.db().loginAttempts.deleteMany({});
    // As it arrives behind Vercel and Caddy: the visitor, then the Vercel edge Caddy heard from.
    const client = new Client();
    await client.post('/auth/login', { email: emailOf.Employee, password: 'wrong' }, { ...forwarded, 'x-forwarded-for': '198.51.100.7, 203.0.113.50' });
    const stored = await mod.db().loginAttempts.findOne({ _id: createHash('sha256').update(`198.51.100.7|${emailOf.Employee}`).digest('hex') });
    expect(stored?.count).toBe(1);
  });

  it('never says the secret in an answer', () => {
    expect(everythingAnswered.join('\n')).not.toContain(SECRET);
  });
});

describe('the PROXY_SECRET setting', () => {
  it('is refused when it is too short to be a secret, without repeating it', async () => {
    const before = process.env.PROXY_SECRET;
    vi.resetModules();
    process.env.PROXY_SECRET = 'short-secret';
    try {
      const refusal = await import('./config').then(() => null, (error: unknown) => error as Error);
      expect(refusal?.message).toMatch(/PROXY_SECRET \(should be at least 32 characters long/);
      expect(refusal?.message).not.toContain('short-secret');
    } finally {
      process.env.PROXY_SECRET = before;
      vi.resetModules();
    }
  });
});

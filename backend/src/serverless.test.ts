/*
 * What has to hold when the API runs as many copies at once (Vercel's serverless instances, or
 * several servers): the sign-in limit is shared through MongoDB, and what a new copy does as it
 * starts cannot undo the work of a copy that is in the middle of a request.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { boot, Client, emailOf, mod, reachable, resetToSample, shutdown } from './testkit';

const NOW = '2026-12-07T04:00:00.000Z';

beforeAll(async () => {
  await boot('serverless');
  if (!reachable) return;
  mod.clock.setTestNow(NOW);
  await resetToSample();
});
afterAll(shutdown);

const digest = (key: string) => createHash('sha256').update(key).digest('hex');
const security = () => import('./http/security');

describe.skipIf(!reachable)('the sign-in limit, kept in MongoDB', () => {
  it('counts in the database, under a digest of the key, so it holds across instances', async () => {
    const { loginLimiter } = await security();
    for (let i = 0; i < 10; i += 1) await loginLimiter.attempt('203.0.113.9|someone@delta.test');
    const stored = await mod.db().loginAttempts.findOne({ _id: digest('203.0.113.9|someone@delta.test') });
    expect(stored?.count).toBe(10);
    // The collection holds no email and no address.
    expect(JSON.stringify(await mod.db().loginAttempts.find().toArray())).not.toMatch(/someone|203\.0\.113/);
    await expect(loginLimiter.attempt('203.0.113.9|someone@delta.test')).rejects.toMatchObject({ status: 429 });
    // Another key is not held up by it.
    await expect(loginLimiter.attempt('203.0.113.9|other@delta.test')).resolves.toBeUndefined();
  });

  it('starts again at one when the window is over, and a success clears the count', async () => {
    const { loginLimiter } = await security();
    await mod.db().loginAttempts.updateOne({ _id: digest('203.0.113.9|someone@delta.test') }, { $set: { resetAt: new Date(Date.now() - 1000) } });
    await loginLimiter.attempt('203.0.113.9|someone@delta.test');
    expect((await mod.db().loginAttempts.findOne({ _id: digest('203.0.113.9|someone@delta.test') }))?.count).toBe(1);
    await loginLimiter.succeed('203.0.113.9|someone@delta.test');
    expect(await mod.db().loginAttempts.countDocuments({ _id: digest('203.0.113.9|someone@delta.test') })).toBe(0);
  });

  it('counts every one of many guesses sent at the same moment', async () => {
    const { loginLimiter } = await security();
    const results = await Promise.allSettled(Array.from({ length: 14 }, () => loginLimiter.attempt('burst|guessed@delta.test')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(10);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(4);
  });

  it('refuses the eleventh wrong password through the API, and keeps a window that ends by itself', async () => {
    const statuses = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await new Client().post('/auth/login', { email: emailOf.Employee, password: `wrong-${i}` })).status);
    expect(statuses).toEqual([...Array<number>(10).fill(401), 429]);
    const indexes = await mod.db().loginAttempts.indexes();
    expect(indexes.find((index) => index.key.resetAt === 1)?.expireAfterSeconds).toBe(0);
  });
});

describe.skipIf(!reachable)('the Admin guard list, when a new instance starts', () => {
  it('is created from the records when it is missing', async () => {
    const { ensureAdmins } = await import('./services/admins');
    const admins = (await mod.db().employees.find({ role: 'Admin', status: { $ne: 'inactive' } }).toArray()).map((d) => d._id).sort();
    await mod.db().meta.deleteOne({ _id: 'admins' });
    await ensureAdmins();
    expect(((await mod.db().meta.findOne({ _id: 'admins' }))?.value as string[]).sort()).toEqual(admins);
  });

  it('is left alone when it exists: another instance may be between its two writes', async () => {
    const { ensureAdmins } = await import('./services/admins');
    // As another instance leaves it while it takes someone off the list, before changing their record.
    await mod.db().meta.updateOne({ _id: 'admins' }, { $set: { value: [] } });
    await ensureAdmins();
    expect((await mod.db().meta.findOne({ _id: 'admins' }))?.value).toEqual([]);
    // A server started alone still rebuilds it in full.
    await mod.admins.rebuildAdmins();
    expect(((await mod.db().meta.findOne({ _id: 'admins' }))?.value as string[]).length).toBeGreaterThan(0);
  });
});

describe.skipIf(!reachable)('leave still being sent, when a new instance starts', () => {
  it('is left alone by a serverless instance while it is younger than the grace period', async () => {
    const leave = await import('./services/leave');
    const tenSecondsAgo = new Date(Date.parse(NOW) - 10_000).toISOString();
    const employeeId = (await mod.db().employees.findOne({ email: emailOf.Employee }))!._id;
    await mod.db().leaveRequests.insertOne({ _id: 'lvr_onitsway', employeeId, leaveYear: 2026, status: 'submitting', submittedAt: tenSecondsAgo } as never);

    // What a serverless instance runs as it starts: the request may be another instance's, on its way.
    await leave.settleLeaveUnfinished(leave.SUBMITTING_GRACE_MS);
    expect(await mod.db().leaveRequests.countDocuments({ _id: 'lvr_onitsway' })).toBe(1);

    // A server started alone knows nothing else is running: it was left by a stop, and goes.
    await leave.settleLeaveUnfinished(0);
    expect(await mod.db().leaveRequests.countDocuments({ _id: 'lvr_onitsway' })).toBe(0);
  });
});

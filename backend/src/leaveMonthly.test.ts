/*
 * Leave given month by month (plan.md D102), end to end against a real MongoDB: one day of
 * casual leave on the 1st of each month, a day not taken staying for the months after, a
 * request the months so far cannot cover, the turn of the leave year, a policy switched
 * between the two ways, and policies saved before the choice existed.
 *
 * The clock only moves forward through the file: 10 March 2026, then April, then January 2027.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startingEntry, zonedToInstant, type AssignmentResult, type ErrorPayload, type LeaveBalancesPayload, type LeavePolicy, type LeaveRequest, type LeaveSetupPayload, type LeaveType, type PolicyEntry } from '@delta-hrms/shared';
import { Client, boot, idOf, mod, reachable, resetToSample, shutdown, signIn } from './testkit';

const ZONE = 'Asia/Kolkata';
const setNow = (date: string, time = '09:30') => mod.clock.setTestNow(zonedToInstant(date, time, ZONE).toISOString());

const emailByKey = (key: string) => mod.seed.DEMO_PEOPLE.find((p) => p.key === key)!.email;
const idByKey = (key: string) => idOf(emailByKey(key));

beforeAll(async () => {
  await boot('leave_monthly');
  if (!reachable) return;
  setNow('2026-03-10', '05:00');
  await resetToSample();
  // Everyone has been here since mid-2024, except Sneha, who joined in February.
  await mod.db().employees.updateMany({}, { $set: { joinDate: '2024-06-01' } });
  await mod.db().employees.updateOne({ email: emailByKey('sneha') }, { $set: { joinDate: '2026-02-15' } });
});
afterAll(shutdown);

const clients = new Map<string, Client>();
async function person(key: string) {
  let client = clients.get(key);
  if (!client) {
    client = await signIn(emailByKey(key));
    clients.set(key, client);
  }
  return client;
}

const made = new Map<string, string>();
const typeId = (code: string) => made.get(code)!;
const entryFor = (code: string, more: Partial<PolicyEntry> = {}): PolicyEntry => ({ ...startingEntry(typeId(code)), ...more });

async function balance(key: string, code: string, year?: number) {
  const answer = await (await person('admin')).get<LeaveBalancesPayload & ErrorPayload>(`/leave/balances?employeeId=${await idByKey(key)}${year ? `&year=${year}` : ''}`);
  expect(answer.status, answer.body?.error ?? '').toBe(200);
  return answer.body.rows.find((row) => row.type.code === code)!.balance;
}
const storedAccount = async (key: string, year = 2026) => mod.db().leaveAccounts.findOne({ _id: `${await idByKey(key)}|${year}` });
const ask = async (key: string, code: string, startDate: string, endDate = startDate) =>
  (await person(key)).post<LeaveRequest & ErrorPayload>('/leave/requests', { leaveTypeId: typeId(code), startDate, endDate, dayPart: 'full', reason: 'Course classes this week' });
async function approve(request: LeaveRequest) {
  const answer = await (await person('manager')).post<LeaveRequest & ErrorPayload>(`/leave/requests/${request.id}/approve`, { note: '' });
  expect(answer.status, answer.body?.error ?? '').toBe(200);
}
const savePolicy = async (name: string, entries: PolicyEntry[]) => (await person('hr')).patch<LeavePolicy & ErrorPayload>(`/leave-policies/${made.get(name)}`, { name, approver: 'manager', entries });

describe.skipIf(!reachable)('leave given month by month', () => {
  it('saves how each kind of leave is given; a caller or a stored policy that does not say gives it in full', async () => {
    const hr = await person('hr');
    for (const type of [
      { name: 'Casual leave', code: 'CL', paid: true, allowHalfDay: true, tone: 'blue' },
      { name: 'Earned leave', code: 'EL', paid: true, allowHalfDay: false, tone: 'green' },
    ]) {
      const created = await hr.post<LeaveType>('/leave-types', type);
      expect(created.status).toBe(201);
      made.set(type.code, created.body.id);
    }

    // Earned leave is sent the way a caller from before this change would: with no "accrual" at all.
    const { accrual: _unsaid, ...earned } = entryFor('EL', { annualDays: 15 });
    const standard = await hr.post<LeavePolicy>('/leave-policies', { name: 'Standard', approver: 'manager', entries: [entryFor('CL', { annualDays: 12, accrual: 'monthly', carryForwardMax: 3 }), earned] });
    expect(standard.status).toBe(201);
    expect(standard.body.entries.map((e) => [e.annualDays, e.accrual])).toEqual([
      [12, 'monthly'],
      [15, 'yearly'],
    ]);
    made.set('Standard', standard.body.id);
    const switching = await hr.post<LeavePolicy>('/leave-policies', { name: 'Switching', approver: 'manager', entries: [entryFor('CL', { annualDays: 12, accrual: 'monthly' }), entryFor('EL', { annualDays: 15 })] });
    made.set('Switching', switching.body.id);

    expect((await hr.post('/leave-policies', { name: 'Weekly', approver: 'manager', entries: [entryFor('CL', { annualDays: 12, accrual: 'weekly' as never })] })).status).toBe(400);

    // A policy stored before the choice existed reads as given in full.
    const old = entryFor('CL', { annualDays: 6 }) as Partial<PolicyEntry>;
    delete old.accrual;
    await mod.db().leavePolicies.insertOne({ _id: 'lvp_older0000000', name: 'Older', nameKey: 'older', approver: 'manager', entries: [old as PolicyEntry], createdAt: '2025-01-01T00:00:00.000Z', updatedAt: '2025-01-01T00:00:00.000Z' });
    const setup = (await hr.get<LeaveSetupPayload>('/leave-policies')).body;
    expect(setup.policies.find((p) => p.name === 'Older')?.entries[0]?.accrual).toBe('yearly');
  });

  it('gives one day on the 1st of each month: on 10 March, January to March', async () => {
    const hr = await person('hr');
    const given = await hr.post<AssignmentResult>('/leave-policies/assign', { policyId: made.get('Standard'), employeeIds: [await idByKey('employee'), await idByKey('sneha')] });
    expect(given.body.assigned).toHaveLength(2);
    await hr.post('/leave-policies/assign', { policyId: made.get('Switching'), employeeIds: [await idByKey('joseph')] });

    expect(await balance('employee', 'CL')).toMatchObject({ granted: 3, available: 3 });
    expect(await balance('employee', 'EL')).toMatchObject({ granted: 15 });
    const casual = (await storedAccount('employee'))!.entries.filter((e) => e.leaveTypeId === typeId('CL'));
    expect(casual.map((e) => [e.period, e.days, e.note])).toEqual([
      ['2026-01', 1, 'Allowance for January 2026'],
      ['2026-02', 1, 'Allowance for February 2026'],
      ['2026-03', 1, 'Allowance for March 2026'],
    ]);
    // Sneha joined in February: February and March.
    expect(await balance('sneha', 'CL')).toMatchObject({ granted: 2 });
  });

  it('keeps a day not taken for the months after, and says when more comes', async () => {
    const march = await ask('employee', 'CL', '2026-03-11', '2026-03-12');
    expect(march.status, march.body.error).toBe(201);
    await approve(march.body);
    expect(await balance('employee', 'CL')).toMatchObject({ granted: 3, taken: 2, available: 1 });

    // Two days in April cannot be asked for in March: only one is there yet.
    setNow('2026-03-20');
    const early = await ask('employee', 'CL', '2026-04-06', '2026-04-07');
    expect(early.status).toBe(422);
    expect(early.body.error).toBe('This needs 2 days of Casual leave and you have 1 day available. Casual leave is given month by month: 1 day more on the 1st of each month.');

    // On 1 April, March's day left over and April's day make two.
    setNow('2026-04-01');
    expect(await balance('employee', 'CL')).toMatchObject({ granted: 4, taken: 2, available: 2 });
    const april = await ask('employee', 'CL', '2026-04-06', '2026-04-07');
    expect(april.status, april.body.error).toBe(201);
    await approve(april.body);
    expect(await balance('employee', 'CL')).toMatchObject({ granted: 4, taken: 4, available: 0 });
    // April was given once, however many writes the account had since.
    expect((await storedAccount('employee'))!.entries.filter((e) => e.period === '2026-04')).toHaveLength(1);
  });

  it('switched to month by month after a year given in full, waits for the next year; switched back, gives the rest at once', async () => {
    expect(await balance('joseph', 'CL')).toMatchObject({ granted: 4 });
    const swapped = await savePolicy('Switching', [entryFor('CL', { annualDays: 12 }), entryFor('EL', { annualDays: 15, accrual: 'monthly' })]);
    expect(swapped.status, swapped.body.error).toBe(200);
    // Casual leave: January to April given, the other eight now. Earned leave: this year's 15 stay, with nothing monthly on top.
    expect(await balance('joseph', 'CL')).toMatchObject({ granted: 12 });
    expect(await balance('joseph', 'EL')).toMatchObject({ granted: 15 });
    // Next year, earned leave goes month by month: in April 2027 that will be four months' worth.
    expect(await balance('joseph', 'EL', 2027)).toMatchObject({ granted: 0 });
  });

  it('turns the year: the old year gets the months it was not yet given, and up to the carry-forward goes on', async () => {
    setNow('2027-01-05');
    // May to December were never written into 2026, which is closed now: they still count.
    expect(await balance('employee', 'CL', 2026)).toMatchObject({ granted: 12, taken: 4, available: 8 });
    // 2027: January's day, and 3 of the 8 left (the policy carries 3 at most).
    expect(await balance('employee', 'CL', 2027)).toMatchObject({ granted: 1, carriedForward: 3, available: 4 });
    expect(await balance('employee', 'EL', 2027)).toMatchObject({ granted: 15, carriedForward: 0 });
    expect(await balance('joseph', 'EL', 2027)).toMatchObject({ granted: 1 });
  });
});

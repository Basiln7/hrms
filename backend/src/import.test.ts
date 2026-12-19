/*
 * End-to-end tests of adding people from a CSV file against a real MongoDB: the check that
 * finds every problem in every row, the import that adds everyone or nobody, and that people
 * added this way are exactly like people added by hand.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ErrorPayload, ImportCheckPayload, ImportResultPayload, MePayload } from '@delta-hrms/shared';
import { as, boot, Client, idOf, mod, reachable, shutdown } from './testkit';

/** Monday 7 December 2026, 09:30 in India. */
const NOW = '2026-12-07T04:00:00.000Z';
const TEMPORARY = /^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/;

beforeAll(async () => {
  await boot('import');
  if (!reachable) return;
  mod.clock.setTestNow(NOW);
  // The sample company with its leave set up, so new people have a default policy to go on.
  await Promise.all(Object.values(mod.db()).map((collection) => (collection as { deleteMany: (filter: object) => Promise<unknown> }).deleteMany({})));
  expect(await mod.seed.seedDemo({ leave: true })).toBe(true);
});
afterAll(shutdown);

const HEADINGS = 'Name,Email,Phone,Role,Department,Designation,Manager email,Join date,Schedule,Schedule starts';
const csv = (...rows: string[]) => [HEADINGS, ...rows].join('\r\n');

const check = async (client: Client, text: string) => client.post<ImportCheckPayload & ErrorPayload>('/employees/import/check', { csv: text, fileName: 'people.csv' });
const run = async (client: Client, text: string, fileName = 'people.csv') => client.post<ImportResultPayload & ErrorPayload>('/employees/import', { csv: text, fileName });
const people = () => mod.db().employees.countDocuments();

describe.skipIf(!reachable)('importing people from a file', () => {
  it('is only for those who manage employees', async () => {
    for (const role of ['Employee', 'Manager'] as const) {
      const client = await as(role);
      expect((await check(client, csv('A Person,a.person@delta.test'))).status).toBe(403);
      expect((await run(client, csv('A Person,a.person@delta.test'))).status).toBe(403);
    }
    expect((await new Client().post('/employees/import/check', { csv: csv('A,a@x.test') })).status).toBe(401);
  });

  it('finds every problem in every row, and adds nobody', async () => {
    const before = await people();
    const file = csv(
      'Priya Raman,priya.raman@delta.test,+91 98765 43210,Employee,sales,Analyst,manager@delta.test,01/12/2026,General 9 to 6,',
      ',nameless@delta.test,,,,,,,,',
      'Bad Email,not-an-email,,,,,,,,',
      'Twin One,twin@delta.test,,,,,,,,',
      'Twin Two,TWIN@delta.test,,,,,,,,',
      'Taken Email,employee@delta.test,,,,,,,,',
      'Odd Role,odd.role@delta.test,,Boss,,,,,,',
      'Would Be HR,would.be.hr@delta.test,,HR,,,,,,',
      'No Department,no.department@delta.test,,,Finance,,,,,',
      'Bad Manager,bad.manager@delta.test,,,,,employee@delta.test,,,',
      'Unknown Manager,unknown.manager@delta.test,,,,,nobody@delta.test,,,',
      'Bad Date,bad.date@delta.test,,,,,,31/02/2026,,',
      'Bad Schedule,bad.schedule@delta.test,,,,,,,Night shift,',
      'Past Start,past.start@delta.test,,,,,,,General 9 to 6,01/12/2026',
      'Start Alone,start.alone@delta.test,,,,,,,,08/12/2026',
      'Under Employee,under.employee@delta.test,,,,,in.file.employee@delta.test,,,',
      'In File Employee,in.file.employee@delta.test,,Employee,,,,,,',
      'Loop One,loop.one@delta.test,,Manager,,,loop.two@delta.test,,,',
      'Loop Two,loop.two@delta.test,,Manager,,,loop.one@delta.test,,,',
      'By Code,by.code@delta.test,,,,,emp-0003,,,',
      'Bad Phone,bad.phone@delta.test,call me,,,,,,,',
    );
    const answer = await check(await as('HR'), file);
    expect(answer.status).toBe(200);
    const problemsOn = (line: number) => answer.body.rows.find((r) => r.line === line)!.problems;

    expect(answer.body.rows).toHaveLength(21);
    expect(problemsOn(2)).toEqual([]);
    expect(answer.body.rows[0]).toMatchObject({ name: 'Priya Raman', email: 'priya.raman@delta.test', role: 'Employee', departmentName: 'Sales', managerLabel: 'Fatima Khan', joinDate: '2026-12-01', scheduleName: 'General 9 to 6', scheduleFrom: '2026-12-07' });
    expect(problemsOn(3)).toEqual(['Name is empty.']);
    expect(problemsOn(4)).toEqual(['Please enter a valid email address.']);
    expect(problemsOn(5)).toEqual(['The same email is on rows 5, 6. Each person needs their own.']);
    expect(problemsOn(6)).toEqual(['The same email is on rows 5, 6. Each person needs their own.']);
    expect(problemsOn(7)).toEqual(['Arjun Das (EMP-0004) already has this email in the HRMS.']);
    expect(problemsOn(8)).toEqual(['"Boss" is not a role. Use Employee, Manager, HR or Admin.']);
    expect(problemsOn(9)).toEqual(['Only an Admin can give the HR and Admin roles.']);
    expect(problemsOn(10)).toEqual(['There is no department called "Finance". Add it under Employees → Departments first, or correct the name.']);
    expect(problemsOn(11)).toEqual(['Manager: Only a Manager, HR or Admin can be someone’s manager. Change their role first.']);
    expect(problemsOn(12)).toEqual(['Nobody in the HRMS or in this file has the email "nobody@delta.test". Use the manager\'s email or code.']);
    expect(problemsOn(13)).toEqual(['Join date: "31/02/2026" is not a date that exists. Dates are read day first.']);
    expect(problemsOn(14)).toEqual(['There is no work schedule called "Night shift". Use the name of a standard schedule, or leave it empty.']);
    expect(problemsOn(15)).toEqual(['Schedule starts: A first schedule can start today at the earliest. Nothing is back-dated.']);
    expect(problemsOn(16)).toEqual(['Schedule starts is filled in, but Schedule is empty. Name the schedule, or leave both empty.']);
    expect(problemsOn(17)).toEqual(['In File Employee (row 18) is not a Manager, HR or Admin in this file, so cannot be someone’s manager.']);
    expect(problemsOn(18)).toEqual([]);
    expect(problemsOn(19)).toEqual(['Their manager reports to them, directly or through others in this file.']);
    expect(problemsOn(20)).toEqual(['Their manager reports to them, directly or through others in this file.']);
    expect(answer.body.rows.find((r) => r.line === 21)).toMatchObject({ managerLabel: 'Fatima Khan', problems: [] });
    expect(problemsOn(22)).toEqual(['Use digits, spaces and + ( ) - only.']);
    expect(answer.body.ready).toBe(3);
    expect(await people()).toBe(before);

    // Importing it is refused as a whole.
    const refused = await run(await as('HR'), file);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toBe('18 rows have problems, so nobody was added. Correct the file and check it again.');
    expect(await people()).toBe(before);
  });

  it('says what is wrong with the file itself', async () => {
    const hr = await as('HR');
    expect((await check(hr, 'Name,Phone\nA,1')).body).toMatchObject({ error: 'The file has no "Email" column. Its first row must be the headings, as in the template.', fields: { file: expect.any(String) } });
    const tooMany = ['Name,Email', ...Array.from({ length: 201 }, (_, i) => `P ${i},p${i}@delta.test`)].join('\n');
    expect((await check(hr, tooMany)).status).toBe(422);
    expect((await check(hr, 'x'.repeat(160 * 1024))).status).toBe(400);
  });

  it('adds everyone in a good file, like "Add employee" does, with managers from the same file', async () => {
    const hr = await as('HR');
    const before = await people();
    const counter = ((await mod.db().meta.findOne({ _id: 'counters' }))!.value as { employeeCode: number }).employeeCode;
    const file = csv(
      // Reports to someone further down the file.
      'Rohan Pillai,rohan.pillai@delta.test,98470 11223,,Support,Support Executive,kavya.menon@delta.test,2026-12-01,Late shift 10 to 7,08/12/2026',
      'Kavya Menon,Kavya.Menon@delta.test,,manager,Support,Support Lead,nisha.varma@delta.test,15 Nov 2026,General 9 to 6,',
      'Sara Joseph,sara.joseph@delta.test,,,support,,KAVYA.MENON@delta.test,,,',
      '"Thomas, Jr. Mathew",thomas.mathew@delta.test,,Employee,,"Analyst, Finance",EMP-0001,,,',
    );
    const checked = await check(hr, file);
    expect(checked.body.ready).toBe(4);

    const answer = await run(hr, file, 'C:\\fakepath\\new joiners.csv');
    expect(answer.status).toBe(201);
    const created = answer.body.created;
    expect(created.map((c) => [c.line, c.employee.name, c.employee.code])).toEqual([
      [2, 'Rohan Pillai', `EMP-${String(counter + 1).padStart(4, '0')}`],
      [3, 'Kavya Menon', `EMP-${String(counter + 2).padStart(4, '0')}`],
      [4, 'Sara Joseph', `EMP-${String(counter + 3).padStart(4, '0')}`],
      [5, 'Thomas, Jr. Mathew', `EMP-${String(counter + 4).padStart(4, '0')}`],
    ]);
    for (const c of created) {
      expect(c.temporaryPassword).toMatch(TEMPORARY);
      expect(c.employee).toMatchObject({ status: 'invited', mustChangePassword: true });
      expect(c.employee).not.toHaveProperty('passwordHash');
    }
    expect(await people()).toBe(before + 4);

    const [rohan, kavya, sara, thomas] = created.map((c) => c.employee);
    expect(kavya).toMatchObject({ email: 'kavya.menon@delta.test', role: 'Manager', managerId: await idOf('nisha.varma@delta.test'), joinDate: '2026-11-15' });
    expect(rohan).toMatchObject({ managerId: kavya!.id, phone: '98470 11223', designation: 'Support Executive', joinDate: '2026-12-01', role: 'Employee' });
    expect(sara!.managerId).toBe(kavya!.id);
    expect(thomas).toMatchObject({ managerId: await idOf('admin@delta.test'), designation: 'Analyst, Finance', departmentId: null });

    // On the default leave policy, with this year's account open; schedules as the file said.
    const policy = ((await mod.db().meta.findOne({ _id: 'leave' }))?.value as { defaultPolicyId: string }).defaultPolicyId;
    expect(rohan!.leavePolicyId).toBe(policy);
    expect(await mod.db().leaveAccounts.countDocuments({ employeeId: { $in: created.map((c) => c.employee.id) } })).toBe(4);
    const assignments = await mod.db().scheduleAssignments.find({ employeeId: { $in: [rohan!.id, kavya!.id, sara!.id] } }).toArray();
    expect(assignments.map((a) => [a.employeeId, a.rules.name, a.effectiveFrom]).sort()).toEqual(
      [
        [rohan!.id, 'Late shift 10 to 7', '2026-12-08'],
        [kavya!.id, 'General 9 to 6', '2026-12-07'],
      ].sort(),
    );

    // The log has each person, and the import.
    const audit = await mod.db().audit.find({ action: { $in: ['employee.created', 'employee.imported'] } }).toArray();
    expect(audit.filter((a) => a.action === 'employee.created').map((a) => a.summary)).toContain(`Added Kavya Menon (${kavya!.code}) as Manager, from new joiners.csv.`);
    expect(audit.filter((a) => a.action === 'employee.imported').map((a) => a.summary)).toEqual(['Imported 4 people from new joiners.csv.']);

    // They sign in with the temporary password and are asked to choose their own first.
    const client = new Client();
    expect((await client.post('/auth/login', { email: 'sara.joseph@delta.test', password: created[2]!.temporaryPassword })).status).toBe(204);
    expect((await client.get<MePayload>('/me')).body.employee.mustChangePassword).toBe(true);
  });

  it('refuses a file of people who are already in, so importing twice adds nobody twice', async () => {
    const hr = await as('HR');
    const answer = await run(hr, csv('Sara Joseph,sara.joseph@delta.test,,,,,,,,'));
    expect(answer.status).toBe(422);
  });

  it('lets an Admin give the HR and Admin roles, and a new Admin counts as one', async () => {
    const admin = await as('Admin');
    const answer = await run(admin, csv('Hema Raj,hema.raj@delta.test,,HR,,,,,,', 'Ajay Kumar,ajay.kumar@delta.test,,Admin,,,,,,'));
    expect(answer.status).toBe(201);
    const ajay = answer.body.created[1]!.employee;
    expect(((await mod.db().meta.findOne({ _id: 'admins' }))!.value as string[])).toContain(ajay.id);
  });

  it('takes nobody in when one of them cannot be stored, and leaves no one half added', async () => {
    const hr = await as('HR');
    const before = await people();
    // The code counter is set back, so the second person's code is one that is taken already.
    const counter = ((await mod.db().meta.findOne({ _id: 'counters' }))!.value as { employeeCode: number }).employeeCode;
    await mod.db().meta.updateOne({ _id: 'counters' }, { $set: { 'value.employeeCode': counter - 1 } });
    const answer = await run(hr, csv('First In,first.in@delta.test,,,,,,,,', 'Second In,second.in@delta.test,,,,,,,,'));
    expect(answer.status).toBe(409);
    expect(await people()).toBe(before);
    expect(await mod.db().employees.countDocuments({ email: { $in: ['first.in@delta.test', 'second.in@delta.test'] } })).toBe(0);
    expect(await mod.db().audit.countDocuments({ summary: /First In|Second In/ })).toBe(0);
  });
});

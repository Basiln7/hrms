import { canBeManager, cleanFileName, grantableRoles, localDateOf, managerBlocker, readImportDate, readImportFile, readImportRole, startBlocker, type ImportCheckPayload, type ImportedPerson, type ImportResultPayload, type ImportRowCheck, type LocalDate, type Role } from '@delta-hrms/shared';
import { hashPassword } from '../auth/passwords';
import { clock } from '../clock';
import { db, fromDoc, isDuplicateKey, nameKey, toDoc, type Account } from '../db';
import type { RequestContext } from '../http/context';
import { conflict, forbidden, unprocessable } from '../http/errors';
import { email as emailSchema, personName, phone as phoneSchema, text } from '../http/schemas';
import { newId } from '../ids';
import { loadOrg } from './access';
import { addAdmin } from './admins';
import { recordAudit, recordAudits } from './audit';
import { nextEmployeeCodes, toPublic } from './employees';
import { openAccount } from './leaveAccounts';
import { defaultPolicyId } from './leaveStore';
import { temporaryPassword } from './people';
import { assignSchedule } from './schedules';

/*
 * Adding many people from one CSV file. The file is checked first, every row and every
 * problem, and nothing is added while any row has one: a file is fixed and chosen again, so
 * nobody is ever half imported. Each person is then added as "Add employee" adds them: invited,
 * with a temporary password shown once, on the default leave policy, and with a schedule when
 * the row names one. The same rules decide what may be given (roles, managers, schedules).
 */

const designationSchema = text(80);

/** One row ready to add, with everything it points at found. */
interface PlannedRow {
  line: number;
  id: string;
  name: string;
  email: string;
  phone: string;
  role: Role;
  departmentId: string | null;
  designation: string;
  managerId: string | null;
  joinDate: LocalDate | null;
  schedule: { scheduleId: string; effectiveFrom: LocalDate } | null;
}

type Checked = { success: true } | { success: false; error: { issues: readonly { message: string }[] } };
const firstMessage = (result: Checked) => (result.success ? null : (result.error.issues[0]?.message ?? 'That is not valid.'));

/**
 * Checks a file against the HRMS as it is now. Returns what the page shows (each row and its
 * problems) and, for the rows without any, what would be added.
 */
async function examine(ctx: RequestContext, csv: string): Promise<{ check: ImportCheckPayload; plan: PlannedRow[] }> {
  if (!ctx.can('employees.manage')) throw forbidden('Your role cannot manage employees.');
  const file = readImportFile(csv);
  if ('error' in file) throw unprocessable(file.error, { file: file.error });

  // Everything the rows point at, read once.
  const emails = file.rows.map((r) => r.values.email.toLowerCase()).filter(Boolean);
  const managerRefs = file.rows.map((r) => r.values.manager.trim()).filter(Boolean);
  const [departments, schedules, existing, org] = await Promise.all([
    db().departments.find({}, { projection: { name: 1, nameKey: 1 } }).toArray(),
    db().schedules.find({}, { projection: { name: 1, nameKey: 1, archived: 1, 'rules.timeZone': 1 } }).toArray(),
    db()
      .employees.find({ $or: [{ email: { $in: [...emails, ...managerRefs.map((m) => m.toLowerCase())] } }, { code: { $in: managerRefs.map((m) => m.toUpperCase()) } }] }, { projection: { name: 1, email: 1, code: 1 } })
      .toArray(),
    loadOrg(),
  ]);
  const departmentByKey = new Map(departments.map((d) => [d.nameKey, d]));
  const scheduleByKey = new Map(schedules.map((s) => [s.nameKey, s]));
  const existingByEmail = new Map(existing.map((e) => [e.email, e]));
  const existingByCode = new Map(existing.map((e) => [e.code.toUpperCase(), e]));

  // Which rows share an email, and which row has each email (managers can be in the same file).
  const linesByEmail = new Map<string, number[]>();
  for (const row of file.rows) {
    const key = row.values.email.toLowerCase();
    if (key) linesByEmail.set(key, [...(linesByEmail.get(key) ?? []), row.line]);
  }
  const ids = new Map(file.rows.map((r) => [r.line, newId('emp')]));
  const roleByLine = new Map<number, Role | null>(file.rows.map((r) => [r.line, readImportRole(r.values.role)]));
  const grantable = grantableRoles(ctx.employee.role);

  const checks: ImportRowCheck[] = [];
  const plan: PlannedRow[] = [];
  /** In-file manager links, to look for loops once every row is read. */
  const managerLineOf = new Map<number, number>();

  for (const row of file.rows) {
    const v = row.values;
    const problems: string[] = [];
    const note = (problem: string | null) => problem && problems.push(problem);

    const name = personName.safeParse(v.name);
    note(v.name ? firstMessage(name) : 'Name is empty.');
    const email = emailSchema.safeParse(v.email);
    note(v.email ? firstMessage(email) : 'Email is empty.');
    const emailKey = email.success ? email.data : v.email.toLowerCase();
    const sameEmail = linesByEmail.get(emailKey) ?? [];
    if (email.success && sameEmail.length > 1) note(`The same email is on rows ${sameEmail.join(', ')}. Each person needs their own.`);
    const taken = email.success ? existingByEmail.get(emailKey) : undefined;
    if (taken) note(`${taken.name} (${taken.code}) already has this email in the HRMS.`);
    const phone = phoneSchema.safeParse(v.phone);
    note(firstMessage(phone));
    const designation = designationSchema.safeParse(v.designation);
    note(firstMessage(designation));

    const role = roleByLine.get(row.line) ?? null;
    if (!role) note(`"${v.role}" is not a role. Use Employee, Manager, HR or Admin.`);
    else if (!grantable.includes(role)) note('Only an Admin can give the HR and Admin roles.');

    let departmentId: string | null = null;
    let departmentName: string | null = null;
    if (v.department) {
      const department = departmentByKey.get(nameKey(v.department));
      if (department) [departmentId, departmentName] = [department._id, department.name];
      else note(`There is no department called "${v.department}". Add it under Employees → Departments first, or correct the name.`);
    }

    const joined = readImportDate(v.joinDate);
    if ('error' in joined) note(`Join date: ${joined.error}`);

    let schedule: PlannedRow['schedule'] = null;
    let scheduleName: string | null = null;
    let scheduleFrom: LocalDate | null = null;
    const from = readImportDate(v.scheduleFrom);
    if ('error' in from) note(`Schedule starts: ${from.error}`);
    if (v.schedule) {
      const found = scheduleByKey.get(nameKey(v.schedule));
      if (!ctx.can('schedules.manage')) note('Your role cannot give people a schedule.');
      else if (!found) note(`There is no work schedule called "${v.schedule}". Use the name of a standard schedule, or leave it empty.`);
      else if (found.archived) note(`The schedule "${found.name}" is archived. Restore it first, or choose another.`);
      else {
        scheduleName = found.name;
        const today = localDateOf(clock.now(), found.rules.timeZone);
        scheduleFrom = 'date' in from && from.date ? from.date : today;
        const blocked = startBlocker(scheduleFrom, today, false);
        if (blocked) note(`Schedule starts: ${blocked}`);
        else schedule = { scheduleId: found._id, effectiveFrom: scheduleFrom };
      }
    } else if (v.scheduleFrom) {
      note('Schedule starts is filled in, but Schedule is empty. Name the schedule, or leave both empty.');
    }

    let managerId: string | null = null;
    let managerLabel: string | null = null;
    if (v.manager) {
      const ref = v.manager.trim();
      // Someone already in the HRMS first: a row in the file with their email cannot be added anyway.
      const known = ref.includes('@') ? existingByEmail.get(ref.toLowerCase()) : existingByCode.get(ref.toUpperCase());
      const inFile = !known && ref.includes('@') ? (linesByEmail.get(ref.toLowerCase()) ?? []) : [];
      if (inFile.length > 0) {
        const managerLine = inFile[0]!;
        const managerRow = file.rows.find((r) => r.line === managerLine)!;
        managerLabel = managerRow.values.name || ref;
        if (managerLine === row.line) note('Nobody can be their own manager.');
        else if (!canBeManager(roleByLine.get(managerLine) ?? 'Employee')) note(`${managerLabel} (row ${managerLine}) is not a Manager, HR or Admin in this file, so cannot be someone’s manager.`);
        else {
          managerId = ids.get(managerLine)!;
          managerLineOf.set(row.line, managerLine);
        }
      } else if (known) {
        managerLabel = known.name;
        const blocked = managerBlocker(org, null, known._id);
        if (blocked) note(`Manager: ${blocked}`);
        else managerId = known._id;
      } else {
        managerLabel = ref;
        note(`Nobody in the HRMS or in this file has the ${ref.includes('@') ? 'email' : 'employee code'} "${ref}". Use the manager's email or code.`);
      }
    }

    checks.push({
      line: row.line,
      name: name.success ? name.data : v.name,
      email: email.success ? email.data : v.email,
      role: role ?? v.role,
      departmentName,
      designation: designation.success ? designation.data : v.designation,
      managerLabel,
      joinDate: 'date' in joined ? joined.date : null,
      scheduleName,
      scheduleFrom: schedule ? scheduleFrom : null,
      problems,
    });
    if (problems.length === 0) {
      plan.push({
        line: row.line,
        id: ids.get(row.line)!,
        name: name.data!,
        email: email.data!,
        phone: phone.data!,
        role: role!,
        departmentId,
        designation: designation.data!,
        managerId,
        joinDate: 'date' in joined ? joined.date : null,
        schedule,
      });
    }
  }

  // Managers named within the file must not go round in a circle (A reports to B, B to A).
  for (const start of managerLineOf.keys()) {
    const seen = new Set<number>([start]);
    for (let at = managerLineOf.get(start); at !== undefined; at = managerLineOf.get(at)) {
      if (at === start) {
        checks.find((c) => c.line === start)!.problems.push('Their manager reports to them, directly or through others in this file.');
        break;
      }
      if (seen.has(at)) break;
      seen.add(at);
    }
  }

  const ready = checks.filter((c) => c.problems.length === 0).length;
  return { check: { rows: checks, ready, ignoredColumns: 'ignoredColumns' in file ? file.ignoredColumns : [] }, plan: plan.filter((p) => checks.find((c) => c.line === p.line)!.problems.length === 0) };
}

/** What the page shows before importing: every row, and what is wrong with any of them. */
export async function checkImport(ctx: RequestContext, csv: string): Promise<ImportCheckPayload> {
  return (await examine(ctx, csv)).check;
}

/** Adds everyone in the file, or nobody. */
export async function runImport(ctx: RequestContext, csv: string, rawFileName: string): Promise<ImportResultPayload> {
  const { check, plan } = await examine(ctx, csv);
  const problems = check.rows.length - check.ready;
  if (problems > 0) {
    throw unprocessable(`${problems} ${problems === 1 ? 'row has a problem' : 'rows have problems'}, so nobody was added. Correct the file and check it again.`);
  }
  const fileName = cleanFileName(rawFileName, 'a file');

  // The slow part, a password digest each, done side by side; the codes are taken in one go, in file order.
  const passwords = plan.map(() => temporaryPassword());
  const [hashes, codes, leavePolicyId] = await Promise.all([Promise.all(passwords.map((p) => hashPassword(p))), nextEmployeeCodes(plan.length), defaultPolicyId()]);
  const now = clock.nowIso();
  const accounts: Account[] = plan.map((row, i) => ({
    id: row.id,
    code: codes[i]!,
    name: row.name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    departmentId: row.departmentId,
    designation: row.designation,
    managerId: row.managerId,
    joinDate: row.joinDate,
    employment: [],
    status: 'invited',
    leavePolicyId,
    mustChangePassword: true,
    createdAt: now,
    updatedAt: now,
    passwordHash: hashes[i]!,
  }));

  try {
    await db().employees.insertMany(accounts.map((a) => toDoc(a)), { ordered: true });
  } catch (error) {
    // Someone took one of these emails between the check and now. Nothing refers to the new
    // records yet, so they are taken out again and the file can simply be imported once more.
    await db().employees.deleteMany({ _id: { $in: accounts.map((a) => a.id) } });
    if (isDuplicateKey(error)) throw conflict('Someone with one of these emails was added just now, so nobody was added. Check the file again.');
    throw error;
  }

  for (const account of accounts) if (account.role === 'Admin') await addAdmin(account.id);
  await recordAudits(
    ctx,
    accounts.map((a) => ({ action: 'employee.created', targetType: 'employee', targetId: a.id, employeeId: a.id, summary: `Added ${a.name} (${a.code}) as ${a.role}, from ${fileName}.`, after: toPublic(a) })),
  );
  await recordAudit(ctx, { action: 'employee.imported', targetType: 'employee', targetId: null, summary: `Imported ${accounts.length} ${accounts.length === 1 ? 'person' : 'people'} from ${fileName}.`, after: { fileName, count: accounts.length, codes: [codes[0], codes.at(-1)] } });

  // Schedules, given together to everyone who starts the same one on the same day.
  const groups = new Map<string, { scheduleId: string; effectiveFrom: LocalDate; employeeIds: string[] }>();
  for (const row of plan) {
    if (!row.schedule) continue;
    const key = `${row.schedule.scheduleId}|${row.schedule.effectiveFrom}`;
    const group = groups.get(key) ?? { ...row.schedule, employeeIds: [] };
    group.employeeIds.push(row.id);
    groups.set(key, group);
  }
  for (const group of groups.values()) await assignSchedule(ctx, { employeeIds: group.employeeIds, scheduleId: group.scheduleId, rules: null, effectiveFrom: group.effectiveFrom, note: `Imported from ${fileName}.` });

  // Each person's leave account for this year, opened now under the policy as it stands, a few at a time.
  if (leavePolicyId) {
    for (let i = 0; i < accounts.length; i += 8) await Promise.all(accounts.slice(i, i + 8).map((a) => openAccount(a.id)));
  }

  const stored = await db().employees.find({ _id: { $in: accounts.map((a) => a.id) } }).toArray();
  const byId = new Map(stored.map((d) => [d._id, toPublic(fromDoc<Account>(d))]));
  const created: ImportedPerson[] = plan.map((row, i) => ({ line: row.line, employee: byId.get(row.id)!, temporaryPassword: passwords[i]! }));
  return { created };
}

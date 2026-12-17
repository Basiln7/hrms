import { z } from 'zod';
import { validateCompany, type CompanySettings } from '@delta-hrms/shared';
import { hashPassword } from '../auth/passwords';
import { clock } from '../clock';
import { db, isDuplicateKey, toDoc, type Account } from '../db';
import { conflict, unprocessable } from '../http/errors';
import { email, password, personName, required } from '../http/schemas';
import { newId } from '../ids';
import { addAdmin } from './admins';
import { recordAudit } from './audit';
import { FIRST_EMPLOYEE_CODE, reserveEmployeeCodes } from './employees';
import { saveCompany } from './settings';

/*
 * The company and its first Admin. This HRMS is Any Items' own, not a service others sign up
 * to, so there is no setup page: the web app only signs people in. Whoever runs the server
 * creates the first Admin once, from the command line (`npm run create-admin`, which calls
 * this), and that Admin adds everyone else from Employees.
 */

export const FIRST_ADMIN_TAKEN = 'This HRMS already has people in it. Sign in as an Admin and add more from Employees.';

const firstAdminInput = z.strictObject({
  companyName: required(200, 'Please enter the company name.'),
  timeZone: z.string().max(80),
  name: personName,
  email,
  password,
});

export type FirstAdminInput = z.input<typeof firstAdminInput>;

export interface FirstAdmin {
  id: string;
  code: string;
  name: string;
  email: string;
  company: CompanySettings;
}

/**
 * Creates the company and its first Admin. It works exactly once. What makes that true is not
 * the count below (two runs could both pass it) but the insert: the first Admin always takes
 * the code EMP-0001, and the database holds one of each code.
 */
export async function createFirstAdmin(raw: unknown): Promise<FirstAdmin> {
  const input = firstAdminInput.parse(raw);
  const company: CompanySettings = { name: input.companyName, timeZone: input.timeZone, weekStartsOn: 'monday', leaveYearStartMonth: 1 };
  const problems = validateCompany(company);
  if (Object.keys(problems).length > 0) {
    const fields = Object.fromEntries(Object.entries(problems).map(([field, message]) => [field === 'name' ? 'companyName' : field, message]));
    throw unprocessable(Object.values(problems)[0]!, fields);
  }
  if ((await db().employees.estimatedDocumentCount()) > 0) throw conflict(FIRST_ADMIN_TAKEN);

  const now = clock.nowIso();
  const admin: Account = {
    id: newId('emp'),
    code: FIRST_EMPLOYEE_CODE,
    name: input.name,
    email: input.email,
    phone: '',
    role: 'Admin',
    departmentId: null,
    designation: '',
    managerId: null,
    joinDate: null,
    employment: [],
    status: 'active',
    leavePolicyId: null,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
    passwordHash: await hashPassword(input.password),
  };
  try {
    await db().employees.insertOne(toDoc(admin));
  } catch (error) {
    if (isDuplicateKey(error)) throw conflict(FIRST_ADMIN_TAKEN);
    throw error;
  }
  // Only the winner of that insert gets here, so these cannot overwrite someone else's.
  await saveCompany(company);
  await addAdmin(admin.id);
  await reserveEmployeeCodes(1);
  await recordAudit({ employee: admin }, { action: 'setup.completed', targetType: 'company', summary: `Set up ${company.name} and created its first Admin, from the command line.`, after: company });
  return { id: admin.id, code: admin.code, name: admin.name, email: admin.email, company };
}

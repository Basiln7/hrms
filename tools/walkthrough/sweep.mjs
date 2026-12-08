/*
 * The second test run on the recording copy (`npm run server`), for what the story does not film:
 * every page for every role, the pages a role must not see, and the actions left out of the
 * video. Run it after `npm run film` (it uses the state the story leaves: Nikhil, the Sales post).
 * Each test is reported on its own; a failure does not stop the others. It changes only the
 * recording copy's database, which the next `npm run film` starts again from the sample.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const APP = 'http://localhost:4321';
const CLOCK = 'http://127.0.0.1:4322/clock';
const PASSWORD = readFileSync(new URL('../../backend/src/seed/demo.ts', import.meta.url), 'utf8').match(/DEMO_PASSWORD = '([^']+)'/)[1];
const EMAIL = { employee: 'employee@delta.test', manager: 'manager@delta.test', hr: 'hr@delta.test', admin: 'admin@delta.test' };

const results = [];
const consoleErrors = [];
const must = (ok, what) => {
  if (!ok) throw new Error(what);
};
async function test(name, fn) {
  try {
    await fn();
    results.push({ ok: true, name });
    console.log(`  ✓ ${name}`);
  } catch (error) {
    results.push({ ok: false, name, why: error.message.split('\n')[0] });
    console.log(`  ✗ ${name} — ${error.message.split('\n')[0]}`);
  }
}
const setClock = async (day, time) => {
  const res = await fetch(CLOCK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ day, time }) });
  if (!res.ok) throw new Error('clock did not move');
};
const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ').trim() : '');
const optionValue = (select, pattern) => select.locator('option').evaluateAll((options, source) => options.find((o) => new RegExp(source, 'i').test(o.textContent ?? ''))?.value, pattern.source);

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function signedIn(role, password = PASSWORD) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|Unauthorized/.test(m.text())) consoleErrors.push(`${role} ${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleErrors.push(`${role} ${page.url()}: ${e.message}`));
  await page.goto(`${APP}/login`);
  const status = await page.evaluate(async ([email, pw]) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: pw, remember: false }) })).status, [EMAIL[role], password]);
  must(status === 204, `${role} could not sign in (${status})`);
  return page;
}
async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('.skeleton') && document.querySelector('main h1, .auth h1'), null, { timeout: 15000 });
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await page.waitForTimeout(200);
}
async function open(page, path) {
  await page.goto(`${APP}${path}`);
  await settle(page);
}
const toastSays = (page, pattern) => page.waitForFunction((source) => [...document.querySelectorAll('[role="status"], .toast')].some((el) => new RegExp(source, 'i').test(el.textContent ?? '')), pattern.source, { timeout: 8000 });

const EMPLOYEE_PAGES = ['/', '/attendance', '/leave', '/holidays', '/announcements', '/profile'];
const PAGES = {
  employee: EMPLOYEE_PAGES,
  manager: [...EMPLOYEE_PAGES, '/team', '/approvals', '/overview', '/records', '/reports'],
  hr: [...EMPLOYEE_PAGES, '/approvals', '/overview', '/employees', '/records', '/schedules', '/leave-setup', '/holiday-calendars', '/announcements/manage', '/reports'],
  admin: [...EMPLOYEE_PAGES, '/approvals', '/overview', '/employees', '/records', '/schedules', '/leave-setup', '/holiday-calendars', '/announcements/manage', '/reports', '/settings', '/audit'],
};
const DENIED = {
  employee: ['/team', '/approvals', '/overview', '/records', '/reports', '/employees', '/schedules', '/leave-setup', '/holiday-calendars', '/announcements/manage', '/settings', '/audit'],
  manager: ['/employees', '/schedules', '/leave-setup', '/holiday-calendars', '/announcements/manage', '/settings', '/audit'],
  hr: ['/settings', '/audit'],
  admin: [],
};

try {
  await setClock(2, '13:00');

  // ── Every page, for every role ──────────────────────────────────────────────
  for (const role of ['employee', 'manager', 'hr', 'admin']) {
    console.log(`Pages: ${role}`);
    const page = await signedIn(role);
    await test(`${role}: the menu holds exactly the pages of the role`, async () => {
      await open(page, '/');
      const links = await page.locator('.sidebar nav a').evaluateAll((as) => as.map((a) => new URL(a.href).pathname));
      must(JSON.stringify([...links].sort()) === JSON.stringify([...PAGES[role]].filter((p) => p !== '/profile').sort()), `menu: ${links.join(' ')}`);
    });
    await test(`${role}: no company card in the sidebar`, async () => {
      must((await page.locator('.side-company').count()) === 0, 'card still there');
      const side = await text(page.locator('.sidebar'));
      must(!side.includes('Delta (sample)') && !side.includes('Asia/Kolkata'), `sidebar reads "${side.slice(0, 80)}"`);
    });
    for (const path of PAGES[role]) {
      await test(`${role}: ${path} opens`, async () => {
        await open(page, path);
        must((await page.locator('.error-state, [role="alert"].error').count()) === 0, 'an error is shown');
        must(!/is not available for your role/.test(await text(page.locator('main'))), 'it says the role may not see it');
      });
    }
    for (const path of DENIED[role]) {
      await test(`${role}: ${path} is refused`, async () => {
        await open(page, path);
        must(/is not available for your role/.test(await text(page.locator('main'))), 'the page opened');
      });
    }
    await page.context().close();
  }

  // ── Employee: Arjun ─────────────────────────────────────────────────────────
  console.log('Employee actions');
  const arjun = await signedIn('employee');
  const { monday } = await (await fetch(CLOCK)).json();
  const nextMonday = new Date(Date.parse(`${monday}T12:00:00Z`) + 7 * 86400000).toISOString().slice(0, 10);
  await test('employee: requests casual leave, then cancels it', async () => {
    await open(arjun, '/leave');
    await arjun.getByRole('button', { name: /request leave/i }).first().click();
    const dialog = arjun.getByRole('dialog');
    const kind = dialog.getByLabel('Kind of leave');
    await kind.selectOption(await optionValue(kind, /casual/));
    await dialog.getByLabel('First day').fill(nextMonday);
    await dialog.getByLabel('Last day').fill(nextMonday);
    await dialog.getByLabel('Reason').fill('A family function.');
    await dialog.getByRole('button', { name: /send request/i }).click();
    await arjun.waitForTimeout(900);
    must((await arjun.getByRole('dialog').count()) === 0, `the request was not accepted: ${await text(arjun.getByRole('dialog'))}`);
    await settle(arjun);
    const row = arjun.locator('li').filter({ hasText: /family function/ }).first();
    must(/waiting/i.test(await text(row)), `it reads "${await text(row)}"`);
    await row.getByRole('button', { name: /^cancel$/i }).click();
    await arjun.getByRole('dialog').getByRole('button', { name: /cancel the request/i }).click();
    await arjun.waitForTimeout(900);
    await settle(arjun);
    must(/cancelled/i.test(await text(arjun.locator('li').filter({ hasText: /family function/ }).first())), 'it does not read Cancelled');
  });
  await test('employee: saves his phone number', async () => {
    await open(arjun, '/profile');
    const phone = arjun.getByLabel('Phone number');
    const before = await phone.inputValue();
    await phone.fill('+91 98470 55555');
    await arjun.getByRole('button', { name: /save phone number/i }).click();
    await arjun.waitForTimeout(800);
    await open(arjun, '/profile');
    must((await arjun.getByLabel('Phone number').inputValue()) === '+91 98470 55555', 'not kept after a reload');
    await arjun.getByLabel('Phone number').fill(before);
    await arjun.getByRole('button', { name: /save phone number/i }).click();
    await arjun.waitForTimeout(600);
  });
  const newPassword = `${randomBytes(10).toString('base64url')}9q`;
  await test('employee: changes his password, signs out, signs in with the new one, changes it back', async () => {
    await open(arjun, '/profile');
    const form = arjun.locator('section[aria-labelledby="profile-password"]');
    const fields = form.locator('input[type="password"]');
    await fields.nth(0).fill(PASSWORD);
    await fields.nth(1).fill(newPassword);
    await fields.nth(2).fill(newPassword);
    await form.getByRole('button', { name: /change password/i }).click();
    await toastSays(arjun, /password is changed/);
    await arjun.getByRole('button', { name: 'Sign out' }).click();
    await arjun.waitForURL(`${APP}/login`);
    await arjun.getByLabel('Email').fill(EMAIL.employee);
    await arjun.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await arjun.getByRole('button', { name: 'Sign in' }).click();
    await arjun.waitForTimeout(1000);
    must(arjun.url().endsWith('/login'), 'the old password still works');
    await arjun.getByLabel('Password', { exact: true }).fill(newPassword);
    await arjun.getByRole('button', { name: 'Sign in' }).click();
    await arjun.waitForURL(`${APP}/`);
    await open(arjun, '/profile');
    const again = arjun.locator('section[aria-labelledby="profile-password"] input[type="password"]');
    await again.nth(0).fill(newPassword);
    await again.nth(1).fill(PASSWORD);
    await again.nth(2).fill(PASSWORD);
    await arjun.locator('section[aria-labelledby="profile-password"]').getByRole('button', { name: /change password/i }).click();
    await toastSays(arjun, /password is changed/);
  });
  await test('employee: a wrong password is refused at sign-in', async () => {
    await arjun.getByRole('button', { name: 'Sign out' }).click();
    await arjun.waitForURL(`${APP}/login`);
    await arjun.getByLabel('Email').fill(EMAIL.employee);
    await arjun.getByLabel('Password', { exact: true }).fill('not-the-password');
    await arjun.getByRole('button', { name: 'Sign in' }).click();
    await arjun.waitForTimeout(900);
    must(arjun.url().endsWith('/login') && (await arjun.locator('[role="alert"]').count()) > 0, 'no refusal shown');
  });
  await arjun.context().close();

  // ── Manager: Fatima ─────────────────────────────────────────────────────────
  console.log('Manager actions');
  const fatima = await signedIn('manager');
  await test('manager: Decided lists the approved correction and leave', async () => {
    await open(fatima, '/approvals');
    await fatima.getByRole('tab', { name: /corrections/i }).click();
    await fatima.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Decided' }).click();
    await fatima.waitForTimeout(800);
    must(/Arjun Das/.test(await text(fatima.locator('main'))) && /approved/i.test(await text(fatima.locator('main'))), 'correction not in Decided');
    await fatima.getByRole('tab', { name: /^leave/i }).click();
    await fatima.waitForTimeout(500);
    const decided = fatima.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Decided' });
    if ((await decided.getAttribute('aria-pressed')) !== 'true') await decided.click();
    await fatima.waitForTimeout(800);
    must(/Arjun Das/.test(await text(fatima.locator('main'))) && /casual/i.test(await text(fatima.locator('main'))), 'leave not in Decided');
  });
  await test('manager: the overview lists the people behind a tile', async () => {
    await open(fatima, '/overview');
    const tile = fatima.locator('.tile-btn').filter({ hasText: /checked in/i }).first();
    await tile.click();
    await fatima.waitForTimeout(700);
    must((await tile.getAttribute('aria-pressed')) === 'true', 'tile not chosen');
    must(/Arjun Das/.test(await text(fatima.locator('section[aria-labelledby="overview-list"]'))), 'Arjun not listed as checked in');
  });
  await test('manager: Attendance records filters by how the day reads', async () => {
    await open(fatima, '/records');
    const status = fatima.getByLabel('How the day reads');
    await status.selectOption(await optionValue(status, /absent/));
    await fatima.waitForLoadState('networkidle');
    await fatima.waitForTimeout(600);
    const rows = await fatima.locator('section[aria-label="Days"] tbody tr').allInnerTexts();
    must(rows.length > 0 && rows.every((r) => /absent/i.test(r)), `rows: ${rows.length}`);
  });
  for (const [path, label] of [['/records', 'records'], ['/reports', 'report']]) {
    await test(`manager: Download CSV gives a CSV file (${label})`, async () => {
      await open(fatima, path);
      const [download] = await Promise.all([fatima.waitForEvent('download', { timeout: 15000 }), fatima.getByRole('button', { name: /download csv/i }).first().click()]);
      const body = readFileSync(await download.path(), 'utf8');
      must(download.suggestedFilename().endsWith('.csv') && body.split('\n').length > 1 && body.includes(','), `file ${download.suggestedFilename()} (${body.length} bytes)`);
    });
  }
  await fatima.context().close();

  // ── HR: Rahul ───────────────────────────────────────────────────────────────
  console.log('HR actions');
  const rahul = await signedIn('hr');
  await test('hr: rejects a waiting leave request with a reason', async () => {
    await open(rahul, '/approvals');
    await rahul.getByRole('tab', { name: /^leave/i }).click();
    await rahul.waitForTimeout(700);
    const card = rahul.locator('section.request').first();
    must((await card.count()) === 1, 'nothing waiting');
    const who = (await card.getAttribute('aria-label')) ?? '';
    await card.getByRole('button', { name: /^reject/i }).click();
    const dialog = rahul.getByRole('dialog');
    await dialog.getByRole('button', { name: /^reject/i }).click();
    must(/say why/i.test(await text(dialog)), 'a rejection without a reason was not stopped');
    await dialog.getByLabel('Reason').fill('Two of the team are already away that day.');
    await dialog.getByRole('button', { name: /^reject/i }).click();
    await rahul.waitForTimeout(900);
    must((await rahul.locator(`section.request[aria-label="${who}"]`).count()) === 0, 'still waiting');
  });
  await test('hr: adds a department, then deletes it', async () => {
    await open(rahul, '/employees');
    await rahul.getByRole('button', { name: /^departments$/i }).click();
    const dialog = rahul.getByRole('dialog');
    await dialog.getByLabel('New department name').fill('Training');
    await dialog.getByRole('button', { name: /^add$/i }).click();
    await rahul.waitForTimeout(800);
    must((await dialog.getByLabel('Name of Training').count()) === 1, 'not added');
    await dialog.getByRole('button', { name: 'Delete Training' }).click();
    await rahul.waitForTimeout(800);
    must((await rahul.getByLabel('Name of Training').count()) === 0, 'not deleted');
  });
  await test('hr: a department that still has people is not deleted, and says why', async () => {
    const dialog = rahul.getByRole('dialog');
    await dialog.getByRole('button', { name: 'Delete Support' }).click();
    await rahul.waitForTimeout(800);
    must((await dialog.getByLabel('Name of Support').count()) === 1, 'it was deleted');
    must(/still in Support/.test(await text(dialog)), `no reason shown: ${(await text(dialog)).slice(0, 160)}`);
    // The refusal is a 409 answer, which the browser logs; it is the expected one.
    for (let i = consoleErrors.length - 1; i >= 0; i--) if (/409/.test(consoleErrors[i])) consoleErrors.splice(i, 1);
    await rahul.keyboard.press('Escape');
  });
  await test('hr: searches and filters employees', async () => {
    await open(rahul, '/employees');
    await rahul.getByLabel('Search people').fill('Divya');
    await rahul.waitForTimeout(800);
    await rahul.waitForLoadState('networkidle');
    const rows = await rahul.locator('section[aria-label="Employees"] tbody tr').allInnerTexts();
    must(rows.length === 1 && rows[0].includes('Divya Thomas'), `rows: ${rows.length}`);
    await open(rahul, '/employees');
    await rahul.getByLabel('Role').selectOption('Manager');
    await rahul.waitForURL(/role=Manager/);
    await rahul.waitForLoadState('networkidle');
    await rahul.waitForTimeout(800);
    const managers = await rahul.locator('section[aria-label="Employees"] tbody tr').allInnerTexts();
    must(managers.length > 0 && managers.every((r) => /manager/i.test(r)), `rows: ${managers.join(' | ').slice(0, 120)}`);
  });
  const openPerson = async (page, name) => {
    await open(page, '/employees');
    await page.getByLabel('Search people').fill(name.split(' ')[0]);
    await page.waitForTimeout(800);
    await page.waitForLoadState('networkidle');
    await page.getByRole('link', { name }).click();
    await page.waitForFunction((n) => document.querySelector('main h1')?.textContent === n, name, { timeout: 10000 });
    await settle(page);
  };
  await test('hr: resets a password (a new temporary one, shown once)', async () => {
    await openPerson(rahul, 'Nikhil Rao');
    await rahul.getByRole('button', { name: /reset password/i }).click();
    await rahul.getByRole('dialog').getByRole('button', { name: /^reset password$/i }).click();
    const shown = rahul.getByRole('dialog').filter({ hasText: 'New temporary password' });
    await shown.waitFor({ timeout: 8000 });
    must(((await shown.locator('code.secret').innerText()).trim().length) >= 8, 'no password shown');
    await shown.getByRole('button', { name: 'Done' }).click();
  });
  await test('hr: deactivates someone, then reactivates them', async () => {
    await openPerson(rahul, 'Nikhil Rao');
    await rahul.getByRole('button', { name: /^deactivate$/i }).click();
    await rahul.getByRole('dialog').getByRole('button', { name: /^deactivate$/i }).click();
    await rahul.waitForTimeout(900);
    await settle(rahul);
    must(/inactive/i.test(await text(rahul.locator('section[aria-label="Person"] .badges'))), `reads ${await text(rahul.locator('section[aria-label="Person"] .badges'))}`);
    await rahul.getByRole('button', { name: /^reactivate$/i }).click();
    await rahul.getByRole('dialog').getByRole('button', { name: /^reactivate$/i }).click();
    await rahul.waitForTimeout(900);
    await settle(rahul);
    must(!/inactive/i.test(await text(rahul.locator('section[aria-label="Person"] .badges'))), 'still inactive');
  });
  await test('hr: copies a schedule, archives it, restores it', async () => {
    await open(rahul, '/schedules');
    await rahul.locator('section.schedule-card[aria-label="General 9 to 6"]').getByRole('link', { name: /copy/i }).click();
    await settle(rahul);
    await rahul.getByLabel('Schedule name').fill('Sweep copy 9 to 6');
    await rahul.getByRole('button', { name: /create schedule/i }).click();
    await rahul.waitForTimeout(1200);
    await open(rahul, '/schedules');
    const card = rahul.locator('section.schedule-card[aria-label="Sweep copy 9 to 6"]');
    must((await card.count()) === 1, 'the copy is not listed');
    await card.getByRole('button', { name: /^archive$/i }).click();
    await rahul.waitForTimeout(900);
    must((await card.count()) === 0, 'still shown after archiving');
    await rahul.getByRole('button', { name: /show archived/i }).click();
    await card.getByRole('button', { name: /^restore$/i }).click();
    await rahul.waitForTimeout(900);
    must(!(await card.getAttribute('data-archived') ?? '').includes('true'), 'not restored');
  });
  await test('hr: Give to people opens for a schedule', async () => {
    await open(rahul, '/schedules');
    await rahul.locator('section.schedule-card[aria-label="General 9 to 6"]').getByRole('button', { name: /give to people/i }).click();
    must(/Give “General 9 to 6” to people/.test(await text(rahul.getByRole('dialog'))), 'no dialog');
    await rahul.keyboard.press('Escape');
  });
  await test('hr: copies the holidays to next year', async () => {
    await open(rahul, '/holiday-calendars');
    await rahul.locator('section[aria-label="Delta holidays"]').getByRole('link', { name: /open/i }).click();
    await settle(rahul);
    await rahul.getByRole('button', { name: /copy these to/i }).click();
    await rahul.getByRole('dialog').getByRole('button', { name: /^copy to/i }).click();
    await rahul.waitForTimeout(1200);
    must(/cop/i.test(await text(rahul.locator('main'))), 'no result shown');
  });
  await test('hr: the kinds of leave are listed', async () => {
    await open(rahul, '/leave-setup');
    await rahul.getByRole('tab', { name: /kinds of leave/i }).click();
    await rahul.waitForTimeout(600);
    const main = await text(rahul.locator('main'));
    must(['Casual leave', 'Earned leave', 'Sick leave', 'Unpaid leave'].every((k) => main.includes(k)), 'a kind is missing');
  });
  await test('hr: leaves a note on someone’s day', async () => {
    await openPerson(rahul, 'Arjun Das');
    await rahul.getByRole('link', { name: /attendance calendar/i }).click();
    await settle(rahul);
    await rahul.locator('button.cal-day[aria-label*="Present"]').first().click();
    await rahul.getByRole('button', { name: /add note/i }).click();
    const note = rahul.getByRole('dialog').filter({ hasText: 'Note on' });
    await note.getByLabel('Note').fill('Worked from the client office.');
    await note.getByRole('button', { name: /^save/i }).click();
    await rahul.waitForTimeout(900);
    must((await rahul.getByRole('button', { name: /change note/i }).count()) === 1 || /client office/.test(await text(rahul.locator('main'))), 'note not shown');
  });
  await test('hr: unpins an announcement, then deletes it', async () => {
    await open(rahul, '/announcements/manage');
    const row = rahul.locator('tbody tr').filter({ hasText: 'Sales training on Monday' });
    await row.getByRole('button', { name: /^unpin/i }).click();
    await rahul.waitForTimeout(800);
    must(!/pinned/i.test(await text(row)), 'still pinned');
    await row.getByRole('button', { name: /^delete/i }).click();
    await rahul.getByRole('dialog').getByRole('button', { name: /^delete/i }).click();
    await rahul.waitForTimeout(900);
    must((await rahul.locator('tbody tr').filter({ hasText: 'Sales training on Monday' }).count()) === 0, 'still listed');
  });
  await rahul.context().close();

  // ── Admin: Anita ────────────────────────────────────────────────────────────
  console.log('Admin actions');
  const anita = await signedIn('admin');
  await test('admin: changes the company name, then changes it back', async () => {
    await open(anita, '/settings');
    const name = anita.getByLabel('Company name');
    const before = await name.inputValue();
    await name.fill(`${before} (renamed)`);
    await anita.getByRole('button', { name: /save settings/i }).click();
    await anita.waitForTimeout(900);
    await open(anita, '/settings');
    must((await anita.getByLabel('Company name').inputValue()) === `${before} (renamed)`, 'not saved');
    await anita.getByLabel('Company name').fill(before);
    await anita.getByRole('button', { name: /save settings/i }).click();
    await anita.waitForTimeout(900);
    await open(anita, '/settings');
    must((await anita.getByLabel('Company name').inputValue()) === before, 'not changed back');
  });
  await test('admin: can change an HR account (Rahul)', async () => {
    await openPerson(anita, 'Rahul Nair');
    await anita.getByRole('button', { name: /change details/i }).click();
    must(/Change Rahul Nair/.test(await text(anita.getByRole('dialog'))), 'no dialog');
    await anita.keyboard.press('Escape');
  });
  await test('admin: the audit log searches and filters', async () => {
    await open(anita, '/audit');
    await anita.getByLabel('Search the log').fill('Nikhil');
    await anita.waitForTimeout(900);
    await anita.waitForLoadState('networkidle');
    const rows = await anita.locator('section[aria-label="Actions"] tbody tr').allInnerTexts();
    must(rows.length > 0 && rows.every((r) => /nikhil/i.test(r)), `rows: ${rows.length}`);
  });
  await anita.context().close();

  // HR cannot change an HR or Admin account.
  const rahul2 = await signedIn('hr');
  await test('hr: cannot change an Admin account', async () => {
    await openPerson(rahul2, 'Anita Menon');
    must((await rahul2.getByRole('button', { name: /change details|reset password|deactivate/i }).count()) === 0, 'account buttons shown');
    must(/Only an Admin can change an HR or Admin account/.test(await text(rahul2.locator('main'))), 'no note');
  });
  await rahul2.context().close();

  await test('no errors in the browser console', async () => must(consoleErrors.length === 0, consoleErrors.join(' / ')));
} finally {
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed.`);
  for (const f of failed) console.log(`FAILED: ${f.name}: ${f.why}`);
  process.exitCode = failed.length ? 1 : 0;
}

/*
 * The test run, and the screenshots for the video.
 *
 * Plays Arjun's course week on the recording copy (`npm run server`), as each person, through
 * the real screens. After every step it checks that the app did what the story says; the first
 * check that fails stops the run, and the screenshots taken so far are not to be used.
 *
 * Output: out/shots/<scene>.png (1920 × 1080) and out/shots/<scene>.json (where the thing the
 * narration is about sits on the screenshot, for the ring drawn round it).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { SCENES } from './story.mjs';

const APP = 'http://localhost:4321';
const CLOCK = 'http://127.0.0.1:4322/clock';
const SHOTS = new URL('./out/shots/', import.meta.url);
const VIEW = { width: 1440, height: 810 };
const SCALE = 4 / 3; // 1440 × 810 CSS pixels → 1920 × 1080 image pixels

// The sample accounts' password is the seed's; it is read from there, not written here again.
const PASSWORD = readFileSync(new URL('../../backend/src/seed/demo.ts', import.meta.url), 'utf8').match(/DEMO_PASSWORD = '([^']+)'/)[1];
const PEOPLE = { arjun: 'employee@delta.test', fatima: 'manager@delta.test', rahul: 'hr@delta.test', anita: 'admin@delta.test' };
// The person HR adds during the story. Their temporary password is read off the screen; the one
// they choose is made up for this run and kept nowhere.
const NIKHIL = { name: 'Nikhil Rao', email: 'nikhil.rao@delta.test' };
const NIKHIL_OWN_PASSWORD = `${randomBytes(12).toString('base64url')}7a`;

const results = [];
const step = (text) => console.log(`  · ${text}`);
function check(ok, what) {
  if (!ok) throw new Error(`CHECK FAILED: ${what}`);
  results.push(what);
  console.log(`  ✓ ${what}`);
}

async function setClock(day, time) {
  const res = await fetch(CLOCK, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ day, time }) });
  if (!res.ok) throw new Error('The clock did not move: is `npm run server` running?');
  return res.json();
}

rmSync(SHOTS, { recursive: true, force: true });
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const consoleErrors = [];

async function personPage() {
  const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: SCALE, reducedMotion: 'reduce', locale: 'en-IN', colorScheme: 'light' });
  await context.addInitScript(() => {
    try {
      if (!localStorage.getItem('delta.hrms.theme')) localStorage.setItem('delta.hrms.theme', 'light');
    } catch {}
  });
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|Unauthorized/.test(m.text())) consoleErrors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => consoleErrors.push(`${page.url()}: ${e.message}`));
  return page;
}

async function signInQuietly(page, who) {
  await page.goto(`${APP}/login`);
  const status = await page.evaluate(
    async ([email, password]) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password, remember: false }) })).status,
    [PEOPLE[who], PASSWORD],
  );
  check(status === 204, `${who} can sign in`);
}

/** A page is settled when its heading is there, no skeleton is left, and nothing is fading in. */
async function settle(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('.skeleton') && document.querySelector('main h1, .auth h1'), null, { timeout: 15000 });
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}' });
  await page.waitForTimeout(300);
}

async function open(page, path) {
  await page.goto(`${APP}${path}`);
  await settle(page);
  const error = await page.locator('.error-state, [role="alert"].error').count();
  check(error === 0, `${path} opens without an error`);
}

/** Scrolls the page so `locator` sits just under the top bar. */
async function scrollUnderTopbar(page, locator) {
  await locator.first().evaluate((el) => {
    const bar = document.querySelector('.topbar')?.getBoundingClientRect().height ?? 0;
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - bar - 16);
  });
  await page.waitForTimeout(250);
}

/** Saves the scene's screenshot and where `focus` (a locator, or a list of them) sits on it. */
async function shot(page, id, focus = []) {
  const scene = SCENES.find((s) => s.id === id);
  if (!scene?.shot) throw new Error(`No scene "${id}" with a shot in story.mjs`);
  const list = Array.isArray(focus) ? focus : [focus];
  if (list[0]) await list[0].scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const boxes = [];
  for (const locator of list) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`Scene ${id}: the thing to point at is not on screen`);
    if (box.y < 0 || box.y + box.height > VIEW.height || box.x < 0 || box.x + box.width > VIEW.width) throw new Error(`Scene ${id}: something to point at is outside the frame (${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)})`);
    boxes.push({ x: box.x * SCALE, y: box.y * SCALE, w: box.width * SCALE, h: box.height * SCALE });
  }
  await page.screenshot({ path: fileURLToPath(new URL(`${id}.png`, SHOTS)) });
  writeFileSync(new URL(`${id}.json`, SHOTS), JSON.stringify({ id, boxes }, null, 2));
  step(`shot: ${id}`);
}

const text = async (locator) => ((await locator.count()) ? (await locator.first().innerText()).replace(/\s+/g, ' ').trim() : '');
/** The value of the option of a <select> whose text matches. */
const optionValue = (select, pattern) => select.locator('option').evaluateAll((options, source) => options.find((o) => new RegExp(source, 'i').test(o.textContent ?? ''))?.value, pattern.source);
/** "Tuesday 8 December", as the calendar's day buttons begin their labels. */
const dayName = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');

try {
  const reset = await fetch(CLOCK.replace('/clock', '/reset'), { method: 'POST' });
  if (!reset.ok) throw new Error('The recording copy could not start again from the sample company.');
  const { monday } = await reset.json();
  const shift = (days) => monday.replace(/\d\d$/, (d) => String(Number(d) + days).padStart(2, '0'));
  const tuesday = shift(1);
  const wednesday = shift(2);
  const friday = shift(4);
  // The holiday Rahul adds: the last day of the year.
  const yearEnd = `${monday.slice(0, 4)}-12-31`;
  console.log(`Story week: Monday ${monday}`);

  // ── Employee: Arjun ─────────────────────────────────────────────────────────
  console.log('Employee: Arjun');
  const arjun = await personPage();

  await setClock(0, '08:58');
  await arjun.goto(`${APP}/login`);
  await settle(arjun);
  await arjun.getByLabel('Email').fill(PEOPLE.arjun);
  await arjun.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await shot(arjun, 'e-signin', [arjun.getByLabel('Email'), arjun.getByRole('button', { name: 'Sign in' })]);
  await arjun.getByRole('button', { name: 'Sign in' }).click();
  await arjun.waitForURL(`${APP}/`);
  check(true, 'Arjun signs in through the sign-in page');

  await setClock(0, '09:04');
  await open(arjun, '/');
  const dial = arjun.locator('.dial');
  check((await arjun.getByRole('button', { name: /check in/i }).count()) > 0, 'Before check-in the dial offers "Check in" (the fingerprint)');
  await shot(arjun, 'e-dial', dial);

  await arjun.getByRole('button', { name: /check in/i }).first().click();
  await arjun.waitForTimeout(800);
  await settle(arjun);
  const headline = await text(arjun.locator('.today-headline'));
  check(/checked in/i.test(headline), `After check-in the card reads "${headline}"`);
  check((await arjun.locator('.dial').getByText(/locked/i).count()) > 0 || (await arjun.locator('.dial [aria-label="Locked"], .dial .dial-face').filter({ hasText: /locked/i }).count()) > 0, 'Just after check-in the dial shows the lock');
  await shot(arjun, 'e-locked', [dial, arjun.locator('.card.today').getByText(/check-out opens/i).first()]);

  // The rest of his dashboard.
  await setClock(0, '09:05');
  await open(arjun, '/');
  const homeCard = (id) => arjun.locator(`section[aria-labelledby="${id}"]`);
  for (const [id, what] of [['home-month', 'the month'], ['home-announcements', 'announcements'], ['home-recent', 'recent days'], ['home-holidays', 'upcoming holidays'], ['home-leave', 'leave']]) {
    check((await homeCard(id).count()) === 1, `His dashboard has a card for ${what}`);
  }
  await scrollUnderTopbar(arjun, homeCard('home-month'));
  await shot(arjun, 'e-dashboard', [homeCard('home-month'), homeCard('home-announcements')]);
  await scrollUnderTopbar(arjun, homeCard('home-recent'));
  await shot(arjun, 'e-dashboard-more', [homeCard('home-recent'), homeCard('home-holidays')]);

  // His profile, and the light or dark look.
  await setClock(0, '09:06');
  await open(arjun, '/profile');
  const me = arjun.locator('section[aria-labelledby="profile-me"]');
  const meText = await text(me);
  check(/Fatima Khan/.test(meText) && /Sales/.test(meText), 'His profile shows his department and his manager');
  await shot(arjun, 'e-profile', [me, arjun.locator('section[aria-labelledby="profile-password"]')]);

  const appearance = arjun.locator('section[aria-labelledby="profile-theme"]');
  await appearance.getByRole('button', { name: /^dark$/i }).click();
  await arjun.waitForTimeout(400);
  check((await arjun.evaluate(() => document.documentElement.dataset.theme)) === 'dark', 'Choosing Dark turns the app dark');
  await shot(arjun, 'e-theme', appearance);
  await appearance.getByRole('button', { name: /^light$/i }).click();
  await arjun.waitForTimeout(400);
  check((await arjun.evaluate(() => document.documentElement.dataset.theme)) === 'light', 'Choosing Light turns it back');

  await setClock(0, '18:12');
  await open(arjun, '/');
  const checkOut = arjun.getByRole('button', { name: /check out/i }).first();
  check((await checkOut.count()) > 0, 'In the evening the dial offers "Check out" (the power sign)');
  await shot(arjun, 'e-checkout', dial);
  await checkOut.click();
  // Checking out asks to confirm when the day is not over yet; at 18:12 it may go straight through.
  const confirm = arjun.getByRole('dialog').getByRole('button', { name: /check out/i });
  if (await confirm.count()) await confirm.click();
  await arjun.waitForTimeout(800);
  await settle(arjun);
  const monHeadline = await text(arjun.locator('.today-headline'));
  check(/checked out|present|done|full day/i.test(monHeadline), `After check-out the card reads "${monHeadline}"`);

  await setClock(1, '09:20');
  await open(arjun, '/');
  await arjun.getByRole('button', { name: /check in/i }).first().click();
  await arjun.waitForTimeout(800);
  await settle(arjun);
  const tueCard = await text(arjun.locator('.card.today'));
  check(/late/i.test(tueCard), 'Checking in at 09:20 is marked late');
  await shot(arjun, 'e-late', [dial, arjun.locator('.today-state')]);

  // He never checks out on Tuesday. Wednesday morning he checks in, and the Tuesday has closed by itself.
  await setClock(2, '08:57');
  await open(arjun, '/');
  await arjun.getByRole('button', { name: /check in/i }).first().click();
  await arjun.waitForTimeout(800);
  await settle(arjun);
  check(/checked in/i.test(await text(arjun.locator('.today-headline'))), 'On Wednesday he checks in at 08:57');

  await setClock(2, '09:02');
  await open(arjun, '/attendance');
  // The calendar cell's label reads "Tuesday 8 December: Unresolved, Late by 20 min, in 09:20".
  const tueName = dayName(tuesday);
  const tueCell = arjun.locator(`button.cal-day[aria-label^="${tueName}:"]`);
  const tueRow = tueCell.and(arjun.locator('button.cal-day[aria-label*="Unresolved"]'));
  console.log(`    ${tueName}: ${await tueCell.getAttribute('aria-label')}`);
  check((await tueRow.count()) > 0, 'On Wednesday, Tuesday reads Unresolved (checked in, no check-out)');
  await shot(arjun, 'e-fix', tueRow.first());

  await tueRow.first().click();
  await arjun.getByRole('button', { name: /ask for a correction/i }).click();
  const dialog = arjun.getByRole('dialog');
  await dialog.getByLabel('What needs correcting').selectOption({ label: 'Missing check-out' });
  await dialog.getByLabel('Check-out should be').fill(`${tuesday}T18:05`);
  await dialog.getByLabel('Reason').fill('Left at 18:05 for my course class and forgot to check out.');
  await arjun.waitForTimeout(300);
  await shot(arjun, 'e-correction', [dialog.getByLabel('What needs correcting'), dialog.getByLabel('Check-out should be'), dialog.getByLabel('Reason')]);
  await dialog.getByRole('button', { name: /send request/i }).click();
  await arjun.waitForTimeout(800);
  check((await arjun.getByRole('dialog').count()) === 0 || !(await text(arjun.getByRole('dialog'))).includes('Send request'), 'The correction request is accepted');

  await setClock(2, '09:06');
  await open(arjun, '/attendance');
  const myRequests = arjun.getByRole('tab', { name: /my requests/i });
  if (await myRequests.count()) await myRequests.click();
  await settle(arjun);
  const waitingRow = arjun.locator('section, li, tr, .card').filter({ hasText: /missing check-out/i }).filter({ hasText: /waiting/i }).last();
  check((await waitingRow.count()) > 0, 'The correction reads Waiting under My requests');
  await shot(arjun, 'e-waiting', waitingRow);

  await setClock(2, '09:08');
  await open(arjun, '/leave');
  await arjun.getByRole('button', { name: /request leave/i }).first().click();
  const leaveDialog = arjun.getByRole('dialog');
  const kind = leaveDialog.getByLabel('Kind of leave');
  await kind.selectOption(await optionValue(kind, /casual/));
  await leaveDialog.getByLabel('First day').fill(friday);
  await leaveDialog.getByLabel('Last day').fill(friday);
  await leaveDialog.getByLabel('Reason').fill('The exam of the online course I am taking.');
  await arjun.waitForTimeout(500);
  await shot(arjun, 'e-leave', [kind, leaveDialog.getByLabel('First day'), leaveDialog.getByRole('button', { name: /send request/i })]);
  await leaveDialog.getByRole('button', { name: /send request/i }).click();
  await arjun.waitForTimeout(800);

  await setClock(2, '09:09');
  await open(arjun, '/leave');
  const pendingLeave = arjun.locator('section, li, tr, .card').filter({ hasText: /casual/i }).filter({ hasText: /waiting/i }).last();
  check((await pendingLeave.count()) > 0, 'The leave request reads Waiting');
  const held = arjun.locator('main').getByText(/1 waiting for approval/i).first();
  check((await held.count()) > 0, 'Casual leave shows 1 day waiting for approval');
  await shot(arjun, 'e-held', [held, pendingLeave]);

  // ── Manager: Fatima ─────────────────────────────────────────────────────────
  console.log('Manager: Fatima');
  const fatima = await personPage();
  await setClock(2, '10:30');
  await signInQuietly(fatima, 'fatima');
  await open(fatima, '/');
  const approvalsLink = fatima.getByRole('link', { name: /approvals/i });
  const waitingCount = Number((await text(approvalsLink)).match(/\d+/)?.[0] ?? 0);
  check(waitingCount >= 2, `Approvals shows ${waitingCount} waiting for Fatima`);
  await shot(fatima, 'm-dashboard', approvalsLink);

  // The Approvals page has two tabs, Leave and Corrections, each counting what waits.
  const decide = async (tabName, cardFilter, what) => {
    await fatima.getByRole('tab', { name: tabName }).click();
    await fatima.waitForTimeout(600);
    const card = fatima.locator('section.request').filter({ hasText: /arjun/i }).filter({ hasText: cardFilter });
    check((await card.count()) === 1, `Arjun’s ${what} is in Fatima’s approvals`);
    return card;
  };
  const approve = async (card, what) => {
    await card.getByRole('button', { name: /^approve/i }).click();
    const dialog = fatima.getByRole('dialog');
    check(/arjun/i.test(await text(dialog)), `Approving asks Fatima to confirm, naming Arjun`);
    await dialog.getByRole('button', { name: /^approve/i }).click();
    await fatima.waitForTimeout(900);
    check((await card.count()) === 0, `Fatima approves the ${what}, and it leaves her list`);
  };

  await setClock(2, '10:31');
  await open(fatima, '/approvals');
  const correctionCard = await decide(/corrections/i, /check-out/i, 'correction');
  await shot(fatima, 'm-correction', [correctionCard]);
  await approve(correctionCard, 'correction');

  await setClock(2, '10:32');
  await open(fatima, '/approvals');
  const leaveCard = await decide(/^leave/i, /casual/i, 'leave request');
  await shot(fatima, 'm-leave', [leaveCard]);
  await approve(leaveCard, 'leave');

  // Her team, one of them, and his month.
  await setClock(2, '10:33');
  await open(fatima, '/team');
  const arjunInTeam = fatima.locator('tbody tr').filter({ hasText: 'Arjun Das' });
  check((await arjunInTeam.count()) === 1, 'My team lists Arjun');
  await shot(fatima, 'm-team', arjunInTeam);

  await setClock(2, '10:34');
  await arjunInTeam.getByRole('link', { name: 'Arjun Das' }).click();
  await settle(fatima);
  check((await text(fatima.locator('main h1'))) === 'Arjun Das', 'She opens Arjun’s page');
  const hisCalendar = fatima.getByRole('link', { name: /attendance calendar/i });
  check((await fatima.getByRole('button', { name: /change details|reset password|deactivate/i }).count()) === 0, 'A manager sees his page, but cannot change his account');
  await shot(fatima, 'm-person', [hisCalendar, fatima.locator('section[aria-labelledby="person-details"]')]);

  await hisCalendar.click();
  await settle(fatima);
  const seenTue = fatima.locator(`button.cal-day[aria-label^="${tueName}:"]`);
  const seenFri = fatima.locator(`button.cal-day[aria-label^="${dayName(friday)}:"]`);
  const seenTueText = (await seenTue.getAttribute('aria-label')) ?? '';
  const seenFriText = (await seenFri.getAttribute('aria-label')) ?? '';
  check(!/unresolved/i.test(seenTueText) && /present/i.test(seenTueText), `In his month Tuesday reads "${seenTueText}"`);
  check(/leave/i.test(seenFriText), `and Friday reads "${seenFriText}"`);
  await shot(fatima, 'm-month', [seenTue, seenFri]);

  await setClock(2, '10:35');
  await open(fatima, '/overview');
  check((await text(fatima.locator('main h1'))) === 'Team overview', 'Fatima’s overview is of her team');
  const tiles = fatima.locator('[role="group"][aria-label="Show the people behind a number"]');
  check((await tiles.locator('button').count()) >= 4, 'The overview counts the day in tiles');
  await shot(fatima, 'm-overview', [tiles]);

  await setClock(2, '10:36');
  await open(fatima, '/records');
  const recordFilters = fatima.locator('[role="group"][aria-label="Filters"]');
  const csv = fatima.getByRole('button', { name: /download csv/i }).first().or(fatima.getByRole('link', { name: /download csv/i }).first());
  check((await fatima.locator('section[aria-label="Days"] tbody tr').filter({ hasText: 'Arjun Das' }).count()) > 0, 'Attendance records lists Arjun’s days');
  await shot(fatima, 'm-records', [recordFilters, csv]);

  // ── HR: Rahul ───────────────────────────────────────────────────────────────
  console.log('HR: Rahul');
  const rahul = await personPage();
  await setClock(2, '11:00');
  await signInQuietly(rahul, 'rahul');
  await open(rahul, '/employees');
  const addEmployee = rahul.getByRole('button', { name: /add employee/i }).first();
  await shot(rahul, 'h-employees', [addEmployee, rahul.locator('section[aria-label="Employees"] .toolbar').first()]);

  // A new person: the form, the temporary password, their page, and their first sign-in.
  await setClock(2, '11:01');
  await addEmployee.click();
  const form = rahul.getByRole('dialog');
  await form.getByLabel('Full name').fill(NIKHIL.name);
  await form.getByLabel('Work email').fill(NIKHIL.email);
  await form.getByLabel('Designation').fill('Sales Executive');
  await form.getByLabel('Role').selectOption('Employee');
  await form.getByLabel('Department').selectOption(await optionValue(form.getByLabel('Department'), /^Sales$/));
  await form.getByLabel('Reports to').selectOption(await optionValue(form.getByLabel('Reports to'), /Fatima Khan/));
  await form.getByLabel('Joined the company').fill(wednesday);
  await form.getByLabel('Work schedule').selectOption(await optionValue(form.getByLabel('Work schedule'), /General 9 to 6/));
  await form.getByLabel('Schedule starts on').fill(wednesday);
  await rahul.evaluate(() => document.activeElement?.blur());
  await rahul.waitForTimeout(300);
  await shot(rahul, 'h-employee-add', [form.getByLabel('Full name'), form.getByLabel('Role'), form.getByLabel('Reports to')]);
  await form.getByRole('button', { name: /^add employee$/i }).click();
  const added = rahul.getByRole('dialog').filter({ hasText: `${NIKHIL.name} is added` });
  await added.waitFor({ timeout: 10000 });
  const secret = added.locator('code.secret');
  const temporary = (await secret.innerText()).trim();
  check(temporary.length >= 8, `${NIKHIL.name} is added, and a temporary password is shown once`);
  // The password is blurred before the picture is taken: the video never shows it.
  await rahul.addStyleTag({ content: 'code.secret{filter:blur(12px)!important;user-select:none}' });
  await shot(rahul, 'h-employee-added', [secret, added.getByRole('button', { name: /copy password/i })]);

  await setClock(2, '11:02');
  await added.getByRole('button', { name: 'Done' }).click();
  await rahul.waitForURL(/\/employees\/[^/]+$/);
  await rahul.waitForFunction((name) => document.querySelector('main h1')?.textContent === name, NIKHIL.name, { timeout: 10000 });
  await settle(rahul);
  check((await text(rahul.locator('main h1'))) === NIKHIL.name, 'Done opens his page');
  const personActions = rahul.locator('section[aria-label="Person"] .actions');
  const actionsText = await text(personActions);
  check(['Attendance calendar', 'Change details', 'Reset password', 'Deactivate'].every((label) => actionsText.includes(label)), 'His page offers Attendance calendar, Change details, Reset password and Deactivate');
  const hisSchedule = rahul.locator('section[aria-labelledby="person-schedule"]');
  check(/General 9 to 6/.test(await text(hisSchedule)), 'He is on General 9 to 6');
  await shot(rahul, 'h-person', [personActions, hisSchedule.locator('.card-head')]);

  await setClock(2, '11:03');
  const nikhil = await personPage();
  await nikhil.goto(`${APP}/login`);
  await settle(nikhil);
  await nikhil.getByLabel('Email').fill(NIKHIL.email);
  await nikhil.getByLabel('Password', { exact: true }).fill(temporary);
  await nikhil.getByRole('button', { name: 'Sign in' }).click();
  await nikhil.waitForFunction(() => document.querySelector('.auth h1')?.textContent?.includes('Choose your own password'), null, { timeout: 10000 });
  await settle(nikhil);
  check(true, 'With the temporary password, he is asked to choose his own');
  // Three fields, in order: the temporary password, the new one, and the new one again.
  const fields = nikhil.locator('.auth-form input[type="password"]');
  check((await fields.count()) === 3, 'The form asks for the temporary password and the new one twice');
  await fields.nth(0).fill(temporary);
  await fields.nth(1).fill(NIKHIL_OWN_PASSWORD);
  await fields.nth(2).fill(NIKHIL_OWN_PASSWORD);
  await nikhil.waitForTimeout(200);
  await shot(nikhil, 'h-first-signin', [nikhil.locator('.auth h1'), fields.nth(1), nikhil.getByRole('button', { name: /save and continue/i })]);
  await nikhil.getByRole('button', { name: /save and continue/i }).click();
  await nikhil.waitForFunction(() => document.querySelector('main .hero h1')?.textContent?.includes('Nikhil'), null, { timeout: 10000 });
  check(true, 'After choosing his own password, his dashboard opens');
  await nikhil.context().close();

  await setClock(2, '11:04');
  await open(rahul, '/schedules');
  const general = rahul.locator('section.schedule-card[aria-label="General 9 to 6"]');
  check((await general.count()) === 1, 'Schedules lists General 9 to 6');
  await shot(rahul, 'h-schedules', general);
  await general.getByRole('link', { name: /open/i }).click();
  await settle(rahul);
  check((await text(rahul.locator('main h1'))) === 'General 9 to 6', 'The schedule opens with its rules');
  const plainWords = rahul.locator('section[aria-labelledby="plain-words"]');
  check((await rahul.getByLabel('Late grace').count()) > 0 && (await plainWords.count()) === 1, 'The rules sit beside the same rules in plain words');
  await shot(rahul, 'h-schedule-edit', [rahul.getByLabel('Starts at'), rahul.getByLabel('Ends at'), plainWords]);

  // Holidays: the company calendar, a new company holiday on 31 December, the list afterwards.
  await setClock(2, '11:05');
  await open(rahul, '/holiday-calendars');
  const calendarCard = rahul.locator('section[aria-label="Delta holidays"]');
  check((await calendarCard.count()) === 1, 'Holiday calendars lists the company calendar');
  await shot(rahul, 'h-holidays', calendarCard);

  await setClock(2, '11:06');
  await calendarCard.getByRole('link', { name: /open/i }).click();
  await settle(rahul);
  await rahul.getByRole('button', { name: /add holiday/i }).first().click();
  const holidayDialog = rahul.getByRole('dialog');
  await holidayDialog.getByLabel('Date').fill(yearEnd);
  await holidayDialog.getByLabel('Kind of day').selectOption({ label: 'Company holiday' });
  await holidayDialog.getByLabel('Name').fill('Year-end day off');
  await holidayDialog.getByLabel('Note').fill('The office is closed for the year end.');
  await rahul.waitForTimeout(300);
  await shot(rahul, 'h-holiday-add', [holidayDialog.getByLabel('Date'), holidayDialog.getByLabel('Kind of day'), holidayDialog.getByLabel('Name')]);
  await holidayDialog.getByRole('button', { name: /^add holiday$/i }).click();
  await rahul.waitForTimeout(900);
  check((await rahul.getByRole('dialog').count()) === 0, 'The holiday is saved');
  await settle(rahul);
  const newHoliday = rahul.locator('tr').filter({ hasText: 'Year-end day off' });
  const newHolidayText = await text(newHoliday);
  check((await newHoliday.count()) === 1 && /company holiday/i.test(newHolidayText), `The calendar lists it: "${newHolidayText}"`);
  // The copy button first: scrolled to, it brings the new row (just above it) into view too.
  await shot(rahul, 'h-holiday-added', [rahul.getByRole('button', { name: /copy these to/i }), newHoliday]);

  // Leave setup: casual leave given month by month, how it is set, the other options, and a change saved.
  await setClock(2, '11:07');
  await open(rahul, '/leave-setup');
  const policyCard = rahul.locator('section[aria-label="Policy Standard leave"]');
  const casualRow = () => policyCard.locator('tbody tr').filter({ hasText: 'Casual leave' });
  const casualRowText = await text(casualRow());
  check(/1 day on the 1st of each month/i.test(casualRowText), `Standard leave gives casual leave month by month: "${casualRowText}"`);
  await shot(rahul, 'h-leave', casualRow());

  await setClock(2, '11:08');
  await policyCard.getByRole('button', { name: /change/i }).click();
  const policyDialog = rahul.getByRole('dialog');
  const casualSet = policyDialog.locator('fieldset').filter({ hasText: 'Casual leave' }).first();
  const given = casualSet.getByLabel('How the days are given');
  await given.selectOption('monthly');
  check((await casualSet.getByLabel('Days a year').inputValue()) === '12' && (await given.inputValue()) === 'monthly', 'The form has casual leave at 12 days a year, given month by month');
  const meaning = casualSet.getByText(/12 days a year: 1 day on the 1st of each month\. A day not taken stays for the months after/);
  check((await meaning.count()) === 1, 'The form says what month by month means');
  await shot(rahul, 'h-leave-monthly', [casualSet.getByLabel('Days a year'), given, meaning]);

  const carry = casualSet.getByLabel('Carry forward, up to');
  await carry.fill('3');
  await rahul.waitForTimeout(200);
  await shot(rahul, 'h-leave-options', [carry, casualSet.getByLabel('Longest run'), casualSet.getByLabel('Notice'), casualSet.getByLabel('May start, days back'), casualSet.getByLabel('After days of service')]);
  await policyDialog.getByRole('button', { name: /save changes/i }).click();
  await rahul.waitForTimeout(900);
  check((await rahul.getByRole('dialog').count()) === 0, 'The policy is saved');
  await settle(rahul);

  await setClock(2, '11:09');
  const savedText = await text(casualRow());
  check(/up to 3 days/i.test(savedText) && /1 day on the 1st of each month/i.test(savedText), `Casual leave now reads "${savedText}"`);
  await shot(rahul, 'h-leave-saved', [casualRow(), policyCard.locator('.card-sub').first()]);

  // Balances: Arjun's leave, and a day of earned leave added with a reason.
  await setClock(2, '11:10');
  await rahul.getByRole('tab', { name: /balances/i }).click();
  await rahul.waitForTimeout(400);
  const person = rahul.getByLabel('Person');
  await person.selectOption(await optionValue(person, /Arjun Das/));
  await rahul.waitForLoadState('networkidle');
  await rahul.getByRole('button', { name: /adjust balance/i }).click();
  const adjust = rahul.getByRole('dialog');
  check(/Adjust Arjun Das’s leave/.test(await text(adjust)), 'Adjust balance opens for Arjun');
  const adjustKind = adjust.getByLabel('Kind of leave');
  await adjustKind.selectOption(await optionValue(adjustKind, /Earned leave/));
  await adjust.getByRole('button', { name: 'Add days', exact: true }).click();
  await adjust.getByLabel('Days').fill('1');
  await adjust.getByLabel('Reason').fill('A day in lieu for the Sunday stock count.');
  await rahul.waitForTimeout(300);
  const addOne = adjust.getByRole('button', { name: /^add 1 day$/i });
  await shot(rahul, 'h-adjust', [adjustKind, adjust.getByLabel('Days'), adjust.getByLabel('Reason'), addOne]);
  await addOne.click();
  await rahul.waitForTimeout(900);
  check((await rahul.getByRole('dialog').count()) === 0, 'The adjustment is saved');
  check((await rahul.locator('main').getByText('A day in lieu for the Sunday stock count.').count()) > 0, 'Arjun’s leave account lists the adjustment, with its reason');

  // A day corrected directly: one of Nisha's open days.
  await setClock(2, '11:11');
  await open(rahul, '/employees');
  await rahul.getByLabel('Search people').fill('Nisha');
  await rahul.waitForTimeout(700);
  await rahul.waitForLoadState('networkidle');
  await rahul.getByRole('link', { name: 'Nisha Varma' }).click();
  await settle(rahul);
  await rahul.getByRole('link', { name: /attendance calendar/i }).click();
  await settle(rahul);
  let openDay = rahul.locator('button.cal-day[aria-label*="Unresolved"]');
  if ((await openDay.count()) === 0) {
    await rahul.getByRole('button', { name: /^previous month/i }).click();
    await rahul.waitForLoadState('networkidle');
    await rahul.waitForTimeout(500);
    openDay = rahul.locator('button.cal-day[aria-label*="Unresolved"]');
  }
  check((await openDay.count()) > 0, `Nisha has a day that reads Unresolved: "${await openDay.last().getAttribute('aria-label')}"`);
  const openDate = await openDay.last().getAttribute('data-date');
  const daysBack = Math.round((Date.parse(wednesday) - Date.parse(openDate)) / 86400000);
  check(daysBack > 7, `That day is ${daysBack} days back, past the 7 days in which she could ask`);
  await openDay.last().click();
  await rahul.getByRole('button', { name: /correct this day/i }).click();
  const direct = rahul.getByRole('dialog').filter({ hasText: 'Save correction' });
  await direct.getByLabel('Check-out').fill(`${openDate}T18:04`);
  await direct.getByLabel('Reason').fill('She left at 18:04 and told HR the next morning.');
  await rahul.waitForTimeout(300);
  await shot(rahul, 'h-direct', [direct.getByLabel('Check-in'), direct.getByLabel('Check-out'), direct.getByLabel('Reason')]);
  await direct.getByRole('button', { name: /save correction/i }).click();
  await rahul.waitForTimeout(900);
  if (await rahul.getByRole('dialog').count()) await rahul.keyboard.press('Escape');
  await rahul.waitForTimeout(400);
  const fixedDay = (await rahul.locator(`button.cal-day[data-date="${openDate}"]`).getAttribute('aria-label')) ?? '';
  check(!/unresolved/i.test(fixedDay), `Her ${openDate} now reads "${fixedDay}"`);

  // An announcement for the Sales team.
  await setClock(2, '11:12');
  await open(rahul, '/announcements/manage');
  await rahul.getByRole('button', { name: /new announcement/i }).first().click();
  const post = rahul.getByRole('dialog');
  await post.getByLabel('Title').fill('Sales training on Monday');
  await post.getByLabel('What it says').fill('A short product training for the Sales team on Monday, 10:00 to 11:00, in the meeting room. Bring your questions.');
  await post.getByRole('button', { name: 'Important', exact: true }).click();
  await post.getByLabel('Pin to the top of the list while it shows').check();
  await post.getByLabel('Who it is for').selectOption('departments');
  await post.getByRole('group', { name: 'Departments' }).getByLabel('Sales').check();
  await rahul.waitForTimeout(300);
  await shot(rahul, 'h-announce', [post.getByLabel('Title'), post.getByRole('button', { name: 'Important', exact: true }), post.getByLabel('Who it is for')]);
  await post.getByRole('button', { name: /post now/i }).click();
  await rahul.waitForTimeout(900);
  check((await rahul.getByRole('dialog').count()) === 0, 'The announcement is posted');
  await settle(rahul);
  const posted = rahul.locator('section[aria-label="All announcements"] tbody tr').filter({ hasText: 'Sales training on Monday' });
  const postedText = await text(posted);
  check((await posted.count()) === 1 && /sales/i.test(postedText), `It is listed: "${postedText}"`);
  await shot(rahul, 'h-announce-posted', posted);

  await setClock(2, '11:13');
  await open(rahul, '/reports');
  await shot(rahul, 'h-reports', rahul.getByRole('button', { name: /download csv/i }).first().or(rahul.getByRole('link', { name: /download csv/i }).first()));

  // ── Admin: Anita ────────────────────────────────────────────────────────────
  console.log('Admin: Anita');
  const anita = await personPage();
  await setClock(2, '11:30');
  await signInQuietly(anita, 'anita');
  await open(anita, '/settings');
  const settings = anita.locator('section[aria-labelledby="settings-company"]');
  check((await anita.getByLabel('Company name').inputValue()).length > 0 && (await anita.getByLabel('Leave year starts in').count()) === 1, 'Settings holds the company name, time zone, week and leave year');
  await shot(anita, 'a-settings', [anita.getByLabel('Company name'), anita.getByLabel('Week starts on'), anita.getByLabel('Leave year starts in')]);
  check((await settings.count()) === 1, 'The settings card is there');

  await setClock(2, '11:31');
  await open(anita, '/employees');
  await anita.getByLabel('Search people').fill('Joseph');
  await anita.waitForTimeout(700);
  await anita.waitForLoadState('networkidle');
  await anita.getByRole('link', { name: 'Joseph Mathew' }).click();
  await settle(anita);
  await anita.getByRole('button', { name: /change details/i }).click();
  const change = anita.getByRole('dialog');
  const role = change.getByLabel('Role');
  check((await role.locator('option[value="HR"]').isEnabled()) && !(await role.locator('option[value="HR"]').isDisabled()), 'An Admin may give the HR role');
  await role.selectOption('HR');
  await anita.waitForTimeout(300);
  await shot(anita, 'a-role', [role, change.getByRole('button', { name: /save changes/i })]);
  await change.getByRole('button', { name: /save changes/i }).click();
  await anita.waitForTimeout(900);
  const roleConfirm = anita.getByRole('dialog').getByRole('button', { name: /^(change|give|yes|confirm|save)/i });
  if ((await anita.getByRole('dialog').count()) && (await roleConfirm.count())) await roleConfirm.first().click();
  await anita.waitForTimeout(600);
  await settle(anita);
  check(/\bHR\b/.test(await text(anita.locator('section[aria-label="Person"] .badges'))), 'Joseph is now HR');

  await setClock(2, '11:32');
  await open(anita, '/audit');
  const whoDidIt = anita.getByLabel('Who did it');
  await whoDidIt.selectOption(await optionValue(whoDidIt, /Fatima Khan/));
  await anita.waitForLoadState('networkidle');
  await anita.waitForTimeout(500);
  const approvedRows = anita.locator('section[aria-label="Actions"] tbody tr').filter({ hasText: /approved/i });
  check((await approvedRows.count()) >= 2, 'Filtered to Fatima, the audit log lists her approvals');
  await shot(anita, 'a-audit', [whoDidIt, approvedRows.first(), approvedRows.nth(1)]);

  // ── Back to Arjun ───────────────────────────────────────────────────────────
  console.log('Back to Arjun');
  await setClock(2, '12:00');
  await open(arjun, '/attendance');
  const fixed = arjun.locator(`button.cal-day[aria-label^="${tueName}:"]`);
  const fixedText = (await fixed.getAttribute('aria-label')) ?? '';
  check(!/unresolved/i.test(fixedText) && /present|late|corrected/i.test(fixedText), `Tuesday now reads "${fixedText}"`);
  await shot(arjun, 'r-done', fixed);

  // His casual leave: a day on the 1st of each month, and what he has not taken still there.
  await setClock(2, '12:01');
  await open(arjun, '/leave');
  const casualCard = arjun.locator('.balances li').filter({ hasText: 'Casual leave' });
  const casualCardText = await text(casualCard);
  check(/\b11 days available/i.test(casualCardText) && /1 day added on the 1st of each month/i.test(casualCardText), `Arjun’s casual leave reads "${casualCardText}"`);
  const account = arjun.locator('section[aria-labelledby="leave-account"]');
  const months = account.locator('tbody tr').filter({ hasText: /Casual leave/ }).filter({ hasText: /Allowance for \w+ \d{4}/ });
  check((await months.count()) >= 3, `His leave account lists casual leave month by month (${await months.count()} months)`);
  check(/1 Dec \d{4}/.test(await text(months.last())), `The latest month's day is dated the 1st: "${await text(months.last())}"`);
  const earned = account.locator('tbody tr').filter({ hasText: 'A day in lieu for the Sunday stock count.' });
  check((await earned.count()) === 1, `Rahul’s earned day is in his account: "${await text(earned)}"`);
  await shot(arjun, 'r-leave', [months.nth((await months.count()) - 2), months.last(), earned]);

  // The holiday Rahul added is on his list.
  await setClock(2, '12:02');
  await open(arjun, '/holidays');
  const hisHoliday = arjun.locator('main').locator('li, tr, article, .holiday').filter({ hasText: 'Year-end day off' }).first();
  check((await hisHoliday.count()) === 1, 'The year-end day off is on Arjun’s holiday list');
  await shot(arjun, 'r-holidays', hisHoliday);

  // Rahul's announcement reaches him, as Sales.
  await setClock(2, '12:03');
  await open(arjun, '/announcements');
  const bell = arjun.locator('.topbar a[href="/announcements"]');
  const unreadBefore = Number(((await bell.getAttribute('aria-label')) ?? '').match(/(\d+) unread/)?.[1] ?? 0);
  check(unreadBefore >= 1, `The bell counts ${unreadBefore} unread`);
  const news = arjun.locator('section[aria-label="Announcements"] button.announcement').filter({ hasText: 'Sales training on Monday' });
  check((await news.count()) === 1 && (await news.getAttribute('data-unread')) !== null, 'Rahul’s post is on Arjun’s list, unread');
  await shot(arjun, 'r-announcement', [bell, news]);
  await news.click();
  await arjun.waitForTimeout(700);
  check(/product training/i.test(await text(arjun.getByRole('dialog'))), 'Opening it shows the whole post');
  await arjun.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click();
  await arjun.waitForTimeout(700);
  await open(arjun, '/announcements');
  const unreadAfter = Number(((await bell.getAttribute('aria-label')) ?? '').match(/(\d+) unread/)?.[1] ?? 0);
  check(unreadAfter === unreadBefore - 1, `Read, the bell counts ${unreadAfter}`);

  check(consoleErrors.length === 0, `No errors in the browser console${consoleErrors.length ? `: ${consoleErrors.join(' / ')}` : ''}`);
  console.log(`\nPASSED: ${results.length} checks.`);
  writeFileSync(new URL('./out/test-run.txt', import.meta.url), `PASSED ${new Date().toISOString()}\n${results.map((r) => `✓ ${r}`).join('\n')}\n`);
} catch (error) {
  console.error(`\nFAILED: ${error.message}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}

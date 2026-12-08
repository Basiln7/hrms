/*
 * The recording copy of the HRMS, for the walkthrough video only.
 *
 * It is the real API and the real built web app on one port (4321), on a throwaway database
 * (`delta_hrms_film`) filled with the sample company and three weeks of history. It runs in
 * test mode, so its clock can be moved, exactly as the automated tests move theirs: the story
 * needs Monday 09:04 and Wednesday 10:30 in one run. Nothing else about the app is changed.
 *
 * A second port (4322, this computer only) moves the clock:
 *   POST /clock {"day": 0, "time": "09:04"}   day 0 is the Monday of this week, in the company's zone
 *   POST /reset                              the sample company again, as at Monday 08:50
 *
 * Run from this folder: `npm run server` (after `npm run build` at the repository root).
 */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const FILM_DB = 'delta_hrms_film';
const PORT = 4321;
const CONTROL_PORT = 4322;

// The settings must be in place before the app's modules read them.
process.env.NODE_ENV = 'test';
process.env.MONGODB_DB = FILM_DB;
process.env.WEB_ORIGIN = `http://localhost:${PORT}`;
process.env.SETUP_CODE = 'film-setup-code-not-used-here';

const root = (path: string) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const WEB_DIST = root('frontend/dist');
if (!existsSync(`${WEB_DIST}/index.html`)) throw new Error('Build the web app first: npm run build, at the repository root.');

const { config } = await import('../../backend/src/config.ts');
// The one rule this file must never break: it works on its own database, never on real data.
if (config.dbName !== FILM_DB || !config.isTest) throw new Error(`Refusing to run: the database is "${config.dbName}", not "${FILM_DB}".`);

const express = (await import('express')).default;
const { connect, disconnect, dropDatabase } = await import('../../backend/src/db.ts');
const { setTestNow } = await import('../../backend/src/clock.ts');
const { seedDemo, DEMO_COMPANY } = await import('../../backend/src/seed/demo.ts');
const { rebuildAdmins } = await import('../../backend/src/services/admins.ts');
const { createApp } = await import('../../backend/src/app.ts');
const { addDays, localDateOf, weekdayOf, zonedToInstant } = await import('@delta-hrms/shared');

const zone = DEMO_COMPANY.timeZone;

// Monday of this week, in the company's zone: the story's day 0.
let monday = localDateOf(new Date(), zone);
while (weekdayOf(monday) !== 'mon') monday = addDays(monday, -1);
const at = (day: number, time: string) => zonedToInstant(addDays(monday, day), time, zone);

// A fresh copy at the start, and again before each run: the story always starts from the same place.
async function freshCopy() {
  await dropDatabase(config.dbName);
  await disconnect();
  await connect(config.mongoUri, config.dbName);
  setTestNow(at(0, '08:50'));
  await seedDemo({ historyDays: 21, holidays: true, leave: true, announcements: true });
  await rebuildAdmins();
  console.log(`[film] Seeded "${FILM_DB}" with the sample company. Story day 0 is Monday ${monday}.`);
}
await connect(config.mongoUri, config.dbName);
await freshCopy();

const app = createApp();
app.use(express.static(WEB_DIST, { index: false }));
app.get(/^(?!\/api\/).*/, (req, res) => {
  if (/\.[a-z0-9]+$/i.test(req.path)) {
    res.status(404).type('text/plain').send('Not found');
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile('index.html', { root: WEB_DIST });
});
const server = app.listen(PORT, () => console.log(`[film] The app: http://localhost:${PORT}`));

const control = express();
control.use(express.json());
control.post('/clock', (req, res) => {
  const { day, time } = req.body as { day: number; time: string };
  const moment = at(day, time);
  setTestNow(moment);
  res.json({ now: moment.toISOString(), date: addDays(monday, day), time });
});
control.get('/clock', (_req, res) => res.json({ monday, zone }));
control.post('/reset', async (_req, res) => {
  await freshCopy();
  res.json({ monday });
});
const controlServer = control.listen(CONTROL_PORT, '127.0.0.1', () => console.log(`[film] The clock: http://127.0.0.1:${CONTROL_PORT}/clock`));

async function shutdown() {
  controlServer.close();
  server.close(async () => {
    await disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

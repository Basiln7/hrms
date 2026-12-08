/*
 * The video: scene cards in the Any Items brand, the narration, and ffmpeg.
 *
 * Reads story.mjs (the words), out/shots (film.mjs) and out/voice (voice.ps1). Draws every
 * card at 1920 × 1080 in Chrome, makes one short clip per scene (the orange ring fades in on
 * what the narration is about), joins them with cross-fades, and lays the narration under
 * them. Writes out/any-items-hrms-workflow.mp4 and .srt, and copies both to docs/video/.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { ROLES, SCENES, TITLE } from './story.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const OUT = here('./out/');
const WORK = here('./out/compose/');
const FINAL = 'any-items-hrms-workflow';
const FPS = 30;
const FADE = 0.4; // seconds of cross-fade between scenes
const LEAD = 0.45; // seconds before the voice starts in each scene
const W = 1920;
const H = 1080;
// Where a screenshot sits on a shot card: its 1920 × 1080 image shown at three quarters.
const WIN = { x: 240, y: 120, w: 1440, h: 810, scale: 0.75 };

const ffmpeg = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

for (const s of SCENES) {
  if (!existsSync(here(`./out/voice/${s.id}.wav`))) throw new Error(`No narration for ${s.id}: run npm run voice first.`);
  if (s.shot && !existsSync(here(`./out/shots/${s.id}.png`))) throw new Error(`No screenshot for ${s.id}: run npm run film first.`);
}
rmSync(WORK, { recursive: true, force: true });
mkdirSync(WORK, { recursive: true });

// ── The brand: the kit's logo drawing (read from the app's copy, never redrawn) and fonts ──
const logoSource = readFileSync(here('../../frontend/src/components/brand/AnyItemsLogo.tsx'), 'utf8');
const logoPart = (name) => logoSource.match(new RegExp(`const ${name} = "([^"]+)"`))[1];
const LOGO = { box: logoPart('LOCKUP_VIEWBOX'), tile: logoPart('TILE'), tag: logoPart('TAG'), any: logoPart('ANY'), items: logoPart('ITEMS') };
const logo = (height, reversed = false) =>
  `<svg viewBox="${LOGO.box}" height="${height}" aria-label="Any Items"><path d="${LOGO.tile}" fill="#ff6a1a"/><path d="${LOGO.tag}" fill="#fff" fill-rule="evenodd"/><path d="${LOGO.any}" fill="${reversed ? '#fff' : '#1c1410'}"/><path d="${LOGO.items}" fill="#ff6a1a"/></svg>`;
const font = (pkg, file) => pathToFileURL(here(`../../node_modules/@fontsource-variable/${pkg}/files/${file}`)).href;

const CSS = `
@font-face { font-family: 'Bricolage'; src: url('${font('bricolage-grotesque', 'bricolage-grotesque-latin-opsz-normal.woff2')}') format('woff2'); font-weight: 200 800; }
@font-face { font-family: 'Geist'; src: url('${font('geist', 'geist-latin-wght-normal.woff2')}') format('woff2'); font-weight: 100 900; }
@font-face { font-family: 'Geist Mono'; src: url('${font('geist-mono', 'geist-mono-latin-wght-normal.woff2')}') format('woff2'); font-weight: 100 900; }
:root { --ink: #1c1410; --ink-2: #30251f; --cream: #faf6f3; --orange: #ff6a1a; --brand-ink: #c2410c; --muted: #6b5e55; --line: rgba(28, 20, 16, 0.1); }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { width: ${W}px; height: ${H}px; overflow: hidden; background: transparent; }
body { font-family: 'Geist', sans-serif; color: var(--ink); -webkit-font-smoothing: antialiased; }
.stage { position: relative; width: ${W}px; height: ${H}px; overflow: hidden; background: var(--cream); }
.stage.light::before { content: ''; position: absolute; inset: -300px -200px auto auto; width: 900px; height: 900px; border-radius: 50%; background: radial-gradient(circle, rgba(255, 106, 26, 0.13), transparent 65%); }
.stage.dark { background: linear-gradient(150deg, var(--ink-2), var(--ink) 60%); color: #fff; }
.stage.dark::after { content: ''; position: absolute; right: -260px; bottom: -380px; width: 1100px; height: 1100px; border-radius: 50%; background: radial-gradient(circle, rgba(255, 106, 26, 0.34), transparent 64%); }
.display { font-family: 'Bricolage', sans-serif; font-variation-settings: 'opsz' 96; font-weight: 700; letter-spacing: -0.03em; line-height: 1.02; }
.label { font-family: 'Geist Mono', monospace; font-weight: 500; font-size: 20px; letter-spacing: 0.16em; text-transform: uppercase; }
.orange { color: var(--brand-ink); }
.dark .orange { color: #ff8a4c; }
.muted { color: var(--muted); }
.dark .muted { color: #b9ada4; }

/* Shot cards */
.top { position: absolute; left: ${WIN.x}px; right: ${W - WIN.x - WIN.w}px; top: 30px; height: 70px; display: flex; align-items: center; justify-content: space-between; gap: 24px; }
.top .who { display: flex; align-items: center; gap: 18px; min-width: 0; }
.chip { display: inline-flex; align-items: center; height: 40px; padding: 0 16px; border-radius: 999px; background: rgba(255, 106, 26, 0.12); color: var(--brand-ink); white-space: nowrap; }
.top h1 { font-size: 46px; white-space: nowrap; }
.ladder { display: flex; align-items: center; gap: 8px; font-family: 'Geist Mono', monospace; font-size: 17px; font-weight: 500; letter-spacing: 0.1em; text-transform: uppercase; color: #9a8d84; white-space: nowrap; }
.ladder b { font-weight: 500; padding: 7px 12px; border-radius: 999px; }
.ladder b.on { background: var(--orange); color: var(--ink); }
.ladder i { font-style: normal; color: #c9bdb4; }
.when { font-family: 'Geist Mono', monospace; font-size: 18px; font-weight: 500; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); padding: 9px 14px; border: 1px solid var(--line); border-radius: 999px; background: #fff; white-space: nowrap; }
.window { position: absolute; left: ${WIN.x}px; top: ${WIN.y}px; width: ${WIN.w}px; height: ${WIN.h}px; border-radius: 18px; overflow: hidden; background: #fff; box-shadow: 0 0 0 1px var(--line), 0 30px 70px -20px rgba(28, 20, 16, 0.32), 0 8px 24px -8px rgba(28, 20, 16, 0.12); }
.window img { display: block; width: 100%; height: 100%; }
.caption { position: absolute; left: ${WIN.x}px; width: ${WIN.w}px; top: ${WIN.y + WIN.h + 22}px; height: 116px; display: flex; align-items: center; font-size: 29px; line-height: 1.34; font-weight: 450; letter-spacing: -0.005em; text-wrap: pretty; }

/* Title, roles, story, chapter and summary cards */
.pad { position: absolute; inset: 120px 160px; display: flex; flex-direction: column; }
.grid4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; }
.tile { position: relative; border-radius: 22px; background: #fff; box-shadow: 0 0 0 1px var(--line), 0 20px 50px -24px rgba(28, 20, 16, 0.25); padding: 34px 32px; }
.tile .n { font-family: 'Bricolage', sans-serif; font-variation-settings: 'opsz' 96; font-weight: 700; font-size: 64px; color: var(--orange); line-height: 1; }
.tile h3 { font-family: 'Bricolage', sans-serif; font-variation-settings: 'opsz' 96; font-weight: 700; font-size: 42px; letter-spacing: -0.02em; margin-top: 18px; }
.tile .person { font-size: 22px; margin-top: 6px; }
.tile p { font-size: 23px; line-height: 1.4; margin-top: 18px; }
.tile .confirms { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--line); font-size: 21px; line-height: 1.4; }
.tile .confirms span { display: block; font-family: 'Geist Mono', monospace; font-size: 15px; letter-spacing: 0.14em; text-transform: uppercase; color: var(--brand-ink); margin-bottom: 6px; }
.arrow { display: flex; align-items: center; gap: 16px; margin-top: 34px; }
.arrow .bar { flex: 1; height: 3px; background: linear-gradient(90deg, rgba(255, 106, 26, 0.15), var(--orange)); border-radius: 3px; }
table { border-collapse: collapse; width: 100%; font-size: 25px; }
td { padding: 17px 20px; border-bottom: 1px solid var(--line); vertical-align: top; line-height: 1.35; }
td:first-child { width: 42%; font-weight: 600; }
`;

const page = (body, kind = 'light') => `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><div class="stage ${kind}">${body}</div></body></html>`;
const ORDER = ['employee', 'manager', 'hr', 'admin'];
const ladder = (current) => `<div class="ladder">${ORDER.map((key) => `<b class="${key === current ? 'on' : ''}">${ROLES[key].role}</b>`).join('<i>›</i>')}</div>`;
const shotScenes = SCENES.filter((s) => s.shot);

function shotCard(scene) {
  const role = ROLES[scene.chapter];
  const img = pathToFileURL(here(`./out/shots/${scene.id}.png`)).href;
  return page(`
    <div class="top">
      <div class="who"><span class="chip label">${esc(role.role)} · ${esc(role.person)}</span><h1 class="display">${esc(scene.title)}</h1></div>
      <div class="who"><span class="when">${esc(scene.when)}</span>${ladder(scene.chapter)}</div>
    </div>
    <div class="window"><img src="${img}"></div>
    <p class="caption" data-fit>${esc(scene.narration)}</p>`);
}

/** The orange ring round what the narration is about, on its own transparent layer, with the rest of the screen dimmed a little. */
function ringLayer(scene) {
  const { boxes } = JSON.parse(readFileSync(here(`./out/shots/${scene.id}.json`), 'utf8'));
  const pad = 10;
  const clip = (b) => {
    const x = Math.max(WIN.x + 4, WIN.x + b.x * WIN.scale - pad);
    const y = Math.max(WIN.y + 4, WIN.y + b.y * WIN.scale - pad);
    const r = Math.min(WIN.x + WIN.w - 4, WIN.x + (b.x + b.w) * WIN.scale + pad);
    const btm = Math.min(WIN.y + WIN.h - 4, WIN.y + (b.y + b.h) * WIN.scale + pad);
    return { x, y, w: Math.max(0, r - x), h: Math.max(0, btm - y) };
  };
  const rects = boxes.map(clip).filter((b) => b.w > 0 && b.h > 0);
  const holes = rects.map((b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="#000"/>`).join('');
  const rings = rects.map((b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="14" fill="none" stroke="#ff6a1a" stroke-width="5" filter="url(#glow)"/>`).join('');
  return `<!doctype html><html><head><style>html,body{margin:0;width:${W}px;height:${H}px;background:transparent;overflow:hidden}</style></head><body>
    <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
      <defs>
        <mask id="m"><rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>${holes}</mask>
        <clipPath id="win"><rect x="${WIN.x}" y="${WIN.y}" width="${WIN.w}" height="${WIN.h}" rx="18"/></clipPath>
        <filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="#ff6a1a" flood-opacity="0.55"/></filter>
      </defs>
      <g clip-path="url(#win)"><rect x="${WIN.x}" y="${WIN.y}" width="${WIN.w}" height="${WIN.h}" fill="rgba(28,20,16,0.2)" mask="url(#m)"/></g>
      ${rings}
    </svg></body></html>`;
}

function titleCard() {
  return page(`
    <div class="pad" style="justify-content:center">
      <div style="display:flex;align-items:center;gap:28px">${logo(118)}<span class="label muted" style="font-size:26px;padding:6px 0 6px 26px;border-left:2px solid rgba(28,20,16,.2)">HRMS</span></div>
      <h1 class="display" style="font-size:150px;margin-top:70px">How it works</h1>
      <p style="font-size:40px;line-height:1.35;margin-top:30px;max-width:1250px" class="muted">Everything each role can do: attendance, corrections, leave, people and settings, from the employee who asks to the person who confirms.</p>
      <p class="label orange" style="margin-top:70px">A walkthrough on sample data · four roles · one story</p>
    </div>`);
}

function rolesCard() {
  const confirms = {
    employee: 'Nothing: their requests go to their manager or HR.',
    manager: 'Their team’s corrections and leave.',
    hr: 'Anyone’s request. Can also correct a day directly.',
    admin: 'Anyone’s request, including HR’s own.',
  };
  const does = {
    employee: 'Checks in and out. Asks for corrections and leave.',
    manager: 'Everything an employee does, plus their team’s days, overview and records.',
    hr: 'People and passwords, schedules, holidays, leave rules, announcements.',
    admin: 'Everything HR does, plus settings, HR and Admin roles, the audit log.',
  };
  return page(`
    <div class="pad" style="inset:80px 140px;justify-content:center">
      <p class="label orange">The four roles · lowest to highest</p>
      <h1 class="display" style="font-size:84px;margin:18px 0 46px">Who does what</h1>
      <div class="grid4">${ORDER.map((key, i) => `
        <div class="tile"><div class="n">${i + 1}</div><h3>${ROLES[key].role}</h3><div class="person muted">${ROLES[key].person}</div>
          <p>${does[key]}</p><div class="confirms"><span>Confirms</span>${confirms[key]}</div></div>`).join('')}
      </div>
      <div class="arrow"><span class="label muted">Less access</span><span class="bar"></span><span class="label orange">More access</span></div>
    </div>`);
}

function storyCard() {
  const days = [
    ['Monday', 'A normal day', 'In at 09:04, out at 18:12.'],
    ['Tuesday', 'A late day', 'In at 09:20, late. Leaves for his class and forgets to check out.'],
    ['Wednesday', 'Two requests', 'Asks to correct Tuesday, and for leave on Friday. Fatima approves both.'],
    ['Friday', 'The exam', 'On approved casual leave.'],
  ];
  return page(`
    <div class="pad" style="inset:80px 140px;justify-content:center">
      <p class="label orange">The story</p>
      <h1 class="display" style="font-size:84px;margin:18px 0 18px">Arjun’s course week</h1>
      <p style="font-size:31px;line-height:1.4;max-width:1300px;margin-bottom:46px" class="muted">Arjun Das, a sales executive, has bought an online course. Its exam is on Friday.</p>
      <div class="grid4">${days.map(([day, head, text]) => `
        <div class="tile"><span class="label orange">${day}</span><h3 style="margin-top:14px">${head}</h3><p>${text}</p></div>`).join('')}
      </div>
    </div>`);
}

function chapterCard(scene) {
  const role = ROLES[scene.chapter];
  const n = ORDER.indexOf(scene.chapter) + 1;
  return page(`
    <div class="pad" style="justify-content:center;z-index:1">
      <p class="label orange">${scene.back ? 'And back to' : `Part ${n} of 4`}</p>
      <h1 class="display" style="font-size:190px;margin-top:26px">${scene.back ? role.person.split(' ')[0] : role.role}</h1>
      <p style="font-size:42px;margin-top:30px">${scene.back ? 'Wednesday, midday' : `${role.person} · ${role.job}`}</p>
      <p class="muted" style="font-size:34px;margin-top:16px;max-width:1200px;line-height:1.4">${scene.back ? 'What his week looks like now.' : role.line}</p>
      <div style="margin-top:80px">${ladder(scene.chapter).replace('class="ladder"', 'class="ladder" style="font-size:22px;color:#8f8278"')}</div>
    </div>`, 'dark');
}

function summaryCard() {
  const rows = [
    ['Check-in and check-out', 'Nobody: the server’s clock records the time'],
    ['A correction (regularisation)', 'The manager above, or HR, or an Admin'],
    ['A leave request', 'The manager above, or HR, or an Admin'],
    ['A request by HR or an Admin', 'Another HR or Admin person'],
    ['Settings, HR and Admin roles', 'An Admin only. Everything is in the audit log.'],
  ];
  return page(`
    <div class="pad" style="inset:80px 160px;justify-content:center">
      <p class="label orange">To sum up</p>
      <h1 class="display" style="font-size:84px;margin:18px 0 40px">Who confirms what</h1>
      <div class="tile" style="padding:14px 26px"><table>${rows.map(([a, b]) => `<tr><td>${a}</td><td class="muted">${b}</td></tr>`).join('')}</table></div>
      <p style="font-size:27px;margin-top:40px" class="muted">Nobody approves their own request. The guide in words: <b style="color:var(--ink)">docs/workflow-guide.md</b></p>
      <div style="position:absolute;right:0;bottom:-30px">${logo(64)}</div>
    </div>`);
}

const CARD = { title: titleCard, roles: rolesCard, story: storyCard, chapter: chapterCard, summary: summaryCard };

// ── 1. Draw the cards ────────────────────────────────────────────────────────
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const tab = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
const step = shotScenes.length;
for (const scene of SCENES) {
  const html = scene.shot ? shotCard(scene) : CARD[scene.card](scene);
  const file = `${WORK}${scene.id}.html`;
  writeFileSync(file, html);
  await tab.goto(pathToFileURL(file).href);
  await tab.evaluate(() => document.fonts.ready);
  // A long caption gets a little smaller so it always fits its two or three lines.
  await tab.evaluate(() => {
    const el = document.querySelector('[data-fit]');
    if (!el) return;
    let size = 29;
    while (el.scrollHeight > el.clientHeight + 1 && size > 22) el.style.fontSize = `${--size}px`;
  });
  await tab.screenshot({ path: `${WORK}${scene.id}.png` });
  if (scene.shot) {
    const ringFile = `${WORK}${scene.id}.ring.html`;
    writeFileSync(ringFile, ringLayer(scene));
    await tab.goto(pathToFileURL(ringFile).href);
    await tab.screenshot({ path: `${WORK}${scene.id}.ring.png`, omitBackground: true });
  }
  process.stdout.write(`  card: ${scene.id}\n`);
}
await browser.close();
console.log(`${SCENES.length} cards drawn (${step} from the app).`);
// `CARDS_ONLY=1 npm run compose` stops here, to look at the cards before the video is made.
if (process.env.CARDS_ONLY) process.exit(0);

// ── 2. One clip per scene, each opening with a cross-fade from the scene before ──
// Every scene but the last gives up its final FADE seconds to the next one fading in over it,
// so clip i plays for `length` seconds, starting where clip i - 1 ends. The clips are then
// joined end to end without being encoded again: light on memory, however many scenes.
const timing = SCENES.map((scene, i) => {
  const voice = seconds(here(`./out/voice/${scene.id}.wav`));
  const tail = scene.card === 'summary' ? 2.2 : scene.card === 'chapter' ? 0.9 : 1.0;
  const duration = Math.max(scene.card === 'chapter' ? 3.0 : 3.5, LEAD + voice + tail + FADE / 2);
  return { scene, voice, length: i === SCENES.length - 1 ? duration : duration - FADE };
});
const starts = timing.map((_, i) => timing.slice(0, i).reduce((sum, t) => sum + t.length, 0));
const still = (file, length) => ['-loop', '1', '-framerate', String(FPS), '-t', length.toFixed(3), '-i', file];
const encode = ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(FPS)];

// The last frame of each scene, its ring included: what the next scene fades in from.
for (const { scene } of timing) {
  const last = `${WORK}${scene.id}.last.png`;
  if (scene.shot) ffmpeg(['-i', `${WORK}${scene.id}.png`, '-i', `${WORK}${scene.id}.ring.png`, '-filter_complex', 'overlay=format=auto', '-frames:v', '1', last]);
  else copyFileSync(`${WORK}${scene.id}.png`, last);
}

const clips = [];
for (const [i, { scene, length }] of timing.entries()) {
  const out = `${WORK}clip-${String(i).padStart(2, '0')}.mp4`;
  const args = still(`${WORK}${scene.id}.png`, length);
  let graph;
  let next = 1;
  if (scene.shot) {
    args.push(...still(`${WORK}${scene.id}.ring.png`, length));
    graph = `[1:v]format=rgba,fade=t=in:st=${(LEAD + 0.5).toFixed(2)}:d=0.5:alpha=1[r];[0:v][r]overlay=format=auto,format=yuv420p,setsar=1[c]`;
    next = 2;
  } else {
    graph = '[0:v]format=yuv420p,setsar=1[c]';
  }
  if (i > 0) {
    args.push(...still(`${WORK}${timing[i - 1].scene.id}.last.png`, FADE + 0.1));
    graph += `;[${next}:v]format=yuv420p,setsar=1[p];[p][c]xfade=transition=fade:duration=${FADE}:offset=0,format=yuv420p[v]`;
  } else {
    graph += ';[c]null[v]';
  }
  ffmpeg([...args, '-filter_complex', graph, '-map', '[v]', '-t', length.toFixed(3), ...encode, out]);
  clips.push(`file '${out.replace(/\\/g, '/')}'`);
}
writeFileSync(`${WORK}clips.txt`, clips.join('\n'));
console.log(`${timing.length} clips made.`);

// ── 3. The narration under them: each scene's voice starts LEAD seconds into its clip ──
const sounds = [];
for (const [i, { scene, length }] of timing.entries()) {
  const out = `${WORK}sound-${String(i).padStart(2, '0')}.wav`;
  ffmpeg(['-i', here(`./out/voice/${scene.id}.wav`), '-af', `adelay=${Math.round(LEAD * 1000)}:all=1,apad,atrim=0:${length.toFixed(3)}`, '-ar', '48000', '-ac', '2', out]);
  sounds.push(`file '${out.replace(/\\/g, '/')}'`);
}
writeFileSync(`${WORK}sound.txt`, sounds.join('\n'));
ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${WORK}sound.txt`, '-c', 'copy', `${WORK}narration.wav`]);

// ── 4. Join the clips end to end, add the sound ─────────────────────────────
const mp4 = `${OUT}${FINAL}.mp4`;
ffmpeg(['-f', 'concat', '-safe', '0', '-i', `${WORK}clips.txt`, '-i', `${WORK}narration.wav`, '-map', '0:v', '-map', '1:a',
  '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-metadata', `title=${TITLE}`, '-shortest', mp4]);

// ── 5. Captions as a file too (for players and sites that show them) ────────
const stamp = (t) => {
  const ms = Math.round(t * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
const srt = timing.map(({ scene, voice }, i) => `${i + 1}\n${stamp(starts[i] + LEAD)} --> ${stamp(starts[i] + LEAD + voice)}\n${scene.narration}\n`).join('\n');
writeFileSync(`${OUT}${FINAL}.srt`, srt);

const docs = here('../../docs/video/');
mkdirSync(docs, { recursive: true });
copyFileSync(mp4, `${docs}${FINAL}.mp4`);
copyFileSync(`${OUT}${FINAL}.srt`, `${docs}${FINAL}.srt`);
const total = seconds(mp4);
console.log(`Video: ${Math.floor(total / 60)} min ${Math.round(total % 60)} s, ${(readFileSync(mp4).length / 1e6).toFixed(1)} MB -> docs/video/${FINAL}.mp4 (+ .srt)`);

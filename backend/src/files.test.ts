/*
 * End-to-end tests of profile photos and CVs against a real MongoDB: what is taken (by what a
 * file really is, not its name), how big, who may add, change, see and download them, how
 * they are sent back, and what the audit log says.
 */
import { crc32, deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CV_MAX_BYTES, CV_MAX_BYTES_ON_VERCEL, cvMaxBytesFor, formatBytes, type DocumentsPayload, type EmployeeRow, type ErrorPayload, type FileInfo, type MePayload, type Page } from '@delta-hrms/shared';
import { as, baseUrl, boot, Client, emailOf, idOf, mod, reachable, resetToSample, shutdown, WEB_ORIGIN } from './testkit';

const NOW = '2026-12-07T04:00:00.000Z';

beforeAll(async () => {
  await boot('files');
  if (!reachable) return;
  mod.clock.setTestNow(NOW);
  await resetToSample();
});
afterAll(shutdown);

/* ---------- Files to send ---------- */

const chunk = (type: string, data: Buffer) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

/** A real PNG of the given size, one grey pixel repeated. */
function png(width: number, height: number) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y += 1) rows[y * (width + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** The start of a JPEG: its markers up to the frame header, which is all that is read of it. */
function jpeg(width: number, height: number) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.alloc(64, 0x11), Buffer.from([0xff, 0xd9])]);
}

/** A WebP with the extended header, which says its size in plain numbers. */
function webp(width: number, height: number) {
  const vp8x = Buffer.alloc(18);
  vp8x.write('VP8X', 0, 'latin1');
  vp8x.writeUInt32LE(10, 4);
  vp8x.writeUIntLE(width - 1, 12, 3);
  vp8x.writeUIntLE(height - 1, 15, 3);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(4 + vp8x.length);
  return Buffer.concat([Buffer.from('RIFF', 'latin1'), size, Buffer.from('WEBP', 'latin1'), vp8x]);
}

const pdf = (extra = 0) => Buffer.concat([Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n'), Buffer.alloc(extra, 0x20), Buffer.from('\n%%EOF\n')]);
const zipNamed = (...names: string[]) => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(26), ...names.map((n) => Buffer.from(n))]);
const docx = () => zipNamed('[Content_Types].xml', '_rels/.rels', 'word/document.xml');
const ole = (...streams: string[]) => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(504), ...streams.map((s) => Buffer.from(s, 'utf16le'))]);

/* ---------- Sending and fetching ---------- */

/** Sends a file as the request's whole body, as the web app does. */
async function put(client: Client, path: string, bytes: Buffer, type: string, headers: Record<string, string> = {}) {
  const response = await fetch(baseUrl() + path, { method: 'PUT', headers: { 'Content-Type': type, ...(client.cookie ? { cookie: client.cookie } : {}), ...headers }, body: bytes });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as (ErrorPayload & Record<string, unknown>) | null };
}

async function fetchFile(client: Client, path: string) {
  const response = await fetch(baseUrl() + path, { headers: client.cookie ? { cookie: client.cookie } : {} });
  return { status: response.status, headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
}

/** The log entries of one kind. The test clock stands still, so they are compared in no particular order. */
const auditOf = (action: string) => mod.db().audit.find({ action }).toArray();

describe.skipIf(!reachable)('profile photos', () => {
  it('HR adds one; it is stored as what it really is and the person now carries its version', async () => {
    const hr = await as('HR');
    const id = await idOf(emailOf.Employee);
    const picture = png(64, 64);
    const sent = await put(hr, `/employees/${id}/photo`, picture, 'image/png');
    expect(sent.status).toBe(200);
    const version = sent.body!.photoVersion as string;
    expect(version).toMatch(/^fil_/);

    const row = (await hr.get<EmployeeRow>(`/employees/${id}`)).body;
    expect(row.photoVersion).toBe(version);
    const list = (await hr.get<Page<EmployeeRow>>('/employees?search=Arjun')).body;
    expect(list.items[0]!.photoVersion).toBe(version);

    const back = await fetchFile(hr, `/employees/${id}/photo?v=${version}`);
    expect(back.status).toBe(200);
    expect(back.headers.get('content-type')).toBe('image/png');
    expect(back.headers.get('x-content-type-options')).toBe('nosniff');
    expect(back.headers.get('cache-control')).toBe('no-store');
    expect(back.bytes.equals(picture)).toBe(true);

    const [entry] = await auditOf('employee.photo.changed');
    expect(entry).toMatchObject({ employeeId: id, summary: "Added Arjun Das's profile photo.", actor: { name: 'Rahul Nair' } });
  });

  it('takes JPEG and WebP too, by their bytes, whatever type the browser claimed', async () => {
    const hr = await as('HR');
    const id = await idOf('divya.thomas@delta.test');
    expect((await put(hr, `/employees/${id}/photo`, jpeg(512, 512), 'application/octet-stream')).status).toBe(200);
    expect((await fetchFile(hr, `/employees/${id}/photo`)).headers.get('content-type')).toBe('image/jpeg');
    expect((await put(hr, `/employees/${id}/photo`, webp(400, 300), 'image/png')).status).toBe(200);
    expect((await fetchFile(hr, `/employees/${id}/photo`)).headers.get('content-type')).toBe('image/webp');
    const summaries = (await auditOf('employee.photo.changed')).filter((e) => e.employeeId === id).map((e) => e.summary);
    expect(summaries.sort()).toEqual(["Added Divya Thomas's profile photo.", "Changed Divya Thomas's profile photo."]);
  });

  it('refuses anything that is not a picture, however it is named, and pictures too big to open safely', async () => {
    const hr = await as('HR');
    const id = await idOf('imran.sheikh@delta.test');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect((await put(hr, `/employees/${id}/photo`, svg, 'image/jpeg')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/photo`, Buffer.from('<html><body>hello</body></html>'), 'image/png')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/photo`, pdf(), 'image/jpeg')).status).toBe(415);
    // A JPEG that is all header and no frame.
    expect((await put(hr, `/employees/${id}/photo`, Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0, 0, 0, 0, 0]), 'image/jpeg')).status).toBe(415);
    const huge = await put(hr, `/employees/${id}/photo`, png(5000, 20), 'image/png');
    expect(huge.status).toBe(422);
    expect(huge.body!.error).toContain('5000 × 20 pixels');
    expect((await put(hr, `/employees/${id}/photo`, png(8, 8), 'image/png')).status).toBe(422);
    const heavy = await put(hr, `/employees/${id}/photo`, Buffer.concat([jpeg(800, 800), Buffer.alloc(1100 * 1024, 1)]), 'image/jpeg');
    expect(heavy.status).toBe(413);
    expect(heavy.body!.error).toMatch(/at most 1 MB/);
    expect((await put(hr, `/employees/${id}/photo`, Buffer.alloc(0), 'image/png')).status).toBe(400);
    // Sent as JSON, it is not a file at all.
    expect((await hr.put(`/employees/${id}/photo`, { photo: 'data:image/png;base64,AAAA' })).status).toBe(400);
    expect(await mod.db().employeeFiles.countDocuments({ employeeId: id })).toBe(0);
    expect((await mod.db().employees.findOne({ _id: id }))!.photoVersion).toBeUndefined();
  });

  it('is seen by whoever may see the person, and by nobody else', async () => {
    const id = await idOf(emailOf.Employee);
    // Arjun himself, and his manager.
    expect((await fetchFile(await as('Employee'), `/employees/${id}/photo`)).status).toBe(200);
    expect((await fetchFile(await as('Manager'), `/employees/${id}/photo`)).status).toBe(200);
    // Another employee, and a manager he does not report to: as if there were nothing there.
    const other = mod.seed.DEMO_PEOPLE.find((p) => p.key === 'sneha')!;
    expect((await fetchFile(await as('Employee'), `/employees/${await idOf(other.email)}/photo`)).status).toBe(404);
    const nisha = new Client();
    await nisha.post('/auth/login', { email: 'nisha.varma@delta.test', password: mod.seed.DEMO_PASSWORD });
    expect((await fetchFile(nisha, `/employees/${id}/photo`)).status).toBe(404);
    expect((await fetchFile(new Client(), `/employees/${id}/photo`)).status).toBe(401);
  });

  it('is changed only by those who may change the person', async () => {
    const employee = await as('Employee');
    const manager = await as('Manager');
    const hr = await as('HR');
    const arjun = await idOf(emailOf.Employee);
    expect((await put(employee, `/employees/${arjun}/photo`, png(64, 64), 'image/png')).status).toBe(403);
    expect((await put(manager, `/employees/${arjun}/photo`, png(64, 64), 'image/png')).status).toBe(403);
    // HR cannot change an Admin's record, nor their own.
    expect((await put(hr, `/employees/${await idOf(emailOf.Admin)}/photo`, png(64, 64), 'image/png')).status).toBe(403);
    const own = await put(hr, `/employees/${await idOf(emailOf.HR)}/photo`, png(64, 64), 'image/png');
    expect(own.status).toBe(403);
    // An Admin may change HR's.
    expect((await put(await as('Admin'), `/employees/${await idOf(emailOf.HR)}/photo`, png(64, 64), 'image/png')).status).toBe(200);
    // A page on another site cannot send one.
    expect((await put(hr, `/employees/${arjun}/photo`, png(64, 64), 'image/png', { Origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await put(hr, `/employees/${arjun}/photo`, png(64, 64), 'image/png', { Origin: WEB_ORIGIN })).status).toBe(200);
  });

  it('comes with the signed-in person, so the app can show their own', async () => {
    const me = (await (await as('Employee')).get<MePayload>('/me')).body;
    expect(me.employee.photoVersion).toMatch(/^fil_/);
  });

  it('can be removed, which takes the bytes away too', async () => {
    const hr = await as('HR');
    const id = await idOf(emailOf.Employee);
    expect((await hr.delete(`/employees/${id}/photo`)).status).toBe(204);
    expect((await hr.get<EmployeeRow>(`/employees/${id}`)).body.photoVersion).toBeUndefined();
    expect((await fetchFile(hr, `/employees/${id}/photo`)).status).toBe(404);
    expect(await mod.db().employeeFiles.countDocuments({ employeeId: id, kind: 'photo' })).toBe(0);
    expect((await hr.delete(`/employees/${id}/photo`)).status).toBe(404);
    expect((await auditOf('employee.photo.removed')).map((e) => e.summary)).toEqual(["Removed Arjun Das's profile photo."]);
  });
});

describe.skipIf(!reachable)('CVs', () => {
  it('HR adds a PDF; the name is kept, cleaned, with the extension of what it really is', async () => {
    const hr = await as('HR');
    const id = await idOf(emailOf.Employee);
    const sent = await put(hr, `/employees/${id}/cv`, pdf(2000), 'application/pdf', { 'X-File-Name': encodeURIComponent('../../Arjun Das résumé "2026".exe') });
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ name: 'Arjun Das résumé 2026.pdf', contentType: 'application/pdf', uploadedBy: { name: 'Rahul Nair' } });

    const documents = (await hr.get<DocumentsPayload>(`/employees/${id}/documents`)).body;
    expect(documents.cv).toMatchObject({ name: 'Arjun Das résumé 2026.pdf', size: pdf(2000).length });
    const [entry] = await auditOf('employee.cv.uploaded');
    expect(entry!.summary).toBe("Added Arjun Das's CV: Arjun Das résumé 2026.pdf (2 KB).");
  });

  it('is always sent as a download, never as a page', async () => {
    const hr = await as('HR');
    const id = await idOf(emailOf.Employee);
    const file = await fetchFile(hr, `/employees/${id}/cv`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    expect(file.headers.get('content-disposition')).toBe(`attachment; filename="Arjun Das resume 2026.pdf"; filename*=UTF-8''Arjun%20Das%20r%C3%A9sum%C3%A9%202026.pdf`);
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(file.headers.get('cache-control')).toBe('no-store');
    expect(file.bytes.equals(pdf(2000))).toBe(true);
    // HR reading someone's CV is written down; the person reading their own is not.
    expect((await auditOf('employee.cv.downloaded')).map((e) => e.summary)).toEqual(["Downloaded Arjun Das's CV (Arjun Das résumé 2026.pdf)."]);
    expect((await fetchFile(await as('Employee'), `/employees/${id}/cv`)).status).toBe(200);
    expect(await auditOf('employee.cv.downloaded')).toHaveLength(1);
  });

  it('is seen by HR, Admin and the person, not by their manager', async () => {
    const id = await idOf(emailOf.Employee);
    const manager = await as('Manager');
    const refused = await manager.get<ErrorPayload>(`/employees/${id}/documents`);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe('Only HR, Admin and the person themself can see their documents.');
    expect((await fetchFile(manager, `/employees/${id}/cv`)).status).toBe(403);
    expect((await (await as('Admin')).get(`/employees/${id}/documents`)).status).toBe(200);
    expect((await (await as('Employee')).get<DocumentsPayload>(`/employees/${id}/documents`)).body.cv?.name).toBe('Arjun Das résumé 2026.pdf');
    // Someone the caller may not see at all does not exist for them.
    expect((await (await as('Employee')).get(`/employees/${await idOf(emailOf.Manager)}/documents`)).status).toBe(404);
  });

  it('takes Word documents, and refuses macros, other Office files and everything else', async () => {
    const hr = await as('HR');
    const id = await idOf('divya.thomas@delta.test');
    const word = await put(hr, `/employees/${id}/cv`, docx(), 'application/octet-stream', { 'X-File-Name': encodeURIComponent('Divya CV') });
    expect(word.status).toBe(200);
    expect(word.body).toMatchObject({ name: 'Divya CV.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    const old = await put(hr, `/employees/${id}/cv`, ole('WordDocument'), 'application/msword', { 'X-File-Name': 'divya.doc' });
    expect(old.status).toBe(200);
    expect(old.body!.name).toBe('divya.doc');

    const macros = await put(hr, `/employees/${id}/cv`, zipNamed('[Content_Types].xml', 'word/document.xml', 'word/vbaProject.bin'), 'application/octet-stream');
    expect(macros.status).toBe(415);
    expect(macros.body!.error).toMatch(/macros/);
    expect((await put(hr, `/employees/${id}/cv`, ole('WordDocument', '_VBA_PROJECT'), 'application/msword')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/cv`, ole('Workbook'), 'application/msword')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/cv`, zipNamed('xl/workbook.xml'), 'application/pdf')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/cv`, Buffer.from('MZ\x90\x00this program cannot be run in DOS mode'), 'application/pdf')).status).toBe(415);
    expect((await put(hr, `/employees/${id}/cv`, Buffer.from('<html><script>alert(1)</script></html>'), 'application/pdf')).status).toBe(415);
    // The refused ones left the last good one in place.
    expect((await hr.get<DocumentsPayload>(`/employees/${id}/documents`)).body.cv?.name).toBe('divya.doc');
    expect((await auditOf('employee.cv.uploaded')).filter((e) => e.employeeId === id).map((e) => e.summary).sort()).toEqual([
      `Added Divya Thomas's CV: Divya CV.docx (${formatBytes(docx().length)}).`,
      `Replaced Divya Thomas's CV: divya.doc (${formatBytes(ole('WordDocument').length)}).`,
    ]);
  });

  it('takes a CV of up to 10 MB on a server of its own, and says so; 4 MB on Vercel', async () => {
    expect(cvMaxBytesFor(false)).toBe(CV_MAX_BYTES);
    expect(cvMaxBytesFor(true)).toBe(CV_MAX_BYTES_ON_VERCEL);
    expect([CV_MAX_BYTES, CV_MAX_BYTES_ON_VERCEL]).toEqual([10 * 1024 * 1024, 4 * 1024 * 1024]);
    const hr = await as('HR');
    const id = await idOf('imran.sheikh@delta.test');
    expect((await hr.get<DocumentsPayload>(`/employees/${id}/documents`)).body.cvMaxBytes).toBe(CV_MAX_BYTES);
    // Over Vercel's limit, which this server is not under.
    expect((await put(hr, `/employees/${id}/cv`, pdf(6 * 1024 * 1024), 'application/pdf')).status).toBe(200);
    expect((await hr.get<DocumentsPayload>(`/employees/${id}/documents`)).body.cv?.size).toBeGreaterThan(6 * 1024 * 1024);
  });

  it('refuses a file over the limit and says how big it was', async () => {
    const hr = await as('HR');
    const id = await idOf('imran.sheikh@delta.test');
    const big = await put(hr, `/employees/${id}/cv`, pdf(CV_MAX_BYTES), 'application/pdf');
    expect(big.status).toBe(413);
    expect(big.body!.error).toBe('That file is 10 MB. A CV can be at most 10 MB.');
    // Far over it, the server stops reading early.
    expect((await put(hr, `/employees/${id}/cv`, pdf(CV_MAX_BYTES * 2), 'application/pdf')).status).toBe(413);
    expect((await put(hr, `/employees/${id}/cv`, pdf(CV_MAX_BYTES - 200), 'application/pdf')).status).toBe(200);
  });

  it('is added and removed only by those who may change the person', async () => {
    const arjun = await idOf(emailOf.Employee);
    expect((await put(await as('Employee'), `/employees/${arjun}/cv`, pdf(), 'application/pdf')).status).toBe(403);
    expect((await put(await as('Manager'), `/employees/${arjun}/cv`, pdf(), 'application/pdf')).status).toBe(403);
    expect((await (await as('Employee')).delete(`/employees/${arjun}/cv`)).status).toBe(403);
    expect((await put(await as('HR'), `/employees/${await idOf(emailOf.Admin)}/cv`, pdf(), 'application/pdf')).status).toBe(403);
  });

  it('can be removed', async () => {
    const hr = await as('HR');
    const id = await idOf(emailOf.Employee);
    expect((await hr.delete(`/employees/${id}/cv`)).status).toBe(204);
    expect((await hr.get<DocumentsPayload>(`/employees/${id}/documents`)).body.cv).toBeNull();
    expect((await fetchFile(hr, `/employees/${id}/cv`)).status).toBe(404);
    expect((await hr.delete(`/employees/${id}/cv`)).status).toBe(404);
    expect((await auditOf('employee.cv.removed')).map((e) => e.summary)).toEqual(["Removed Arjun Das's CV (Arjun Das résumé 2026.pdf)."]);
  });

  it('never sends the bytes with a description', async () => {
    const info = (await (await as('HR')).get<DocumentsPayload>(`/employees/${await idOf('divya.thomas@delta.test')}/documents`)).body.cv as FileInfo & { data?: unknown };
    expect(info.data).toBeUndefined();
    expect(Object.keys(info).sort()).toEqual(['contentType', 'name', 'size', 'uploadedAt', 'uploadedBy']);
  });
});

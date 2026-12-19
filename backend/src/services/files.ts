import { createHash } from 'node:crypto';
import { Binary } from 'mongodb';
import { accountBlocker, cleanFileName, CV_TYPES, cvMaxBytesFor, formatBytes, PHOTO_MAX_BYTES, PHOTO_MAX_SIDE_PX, type DocumentsPayload, type DocumentType, type FileInfo, type PhotoType } from '@delta-hrms/shared';
import { clock } from '../clock';
import { config } from '../config';
import { db, employeeFileId, fromDoc, type Account, type EmployeeFileDoc, type EmployeeFileKind } from '../db';
import type { RequestContext } from '../http/context';
import { badRequest, forbidden, HttpError, notFound, unprocessable } from '../http/errors';
import { newId } from '../ids';
import { objectKeyFor, objectStore } from '../storage';
import { assertInScope, guardOwnRecord } from './access';
import { recordAudit } from './audit';

/*
 * Profile photos and CVs. A file is believed to be what its first bytes say it is, never what
 * its name or the browser claims: a page saved as "photo.jpg" is not a picture, and is refused.
 *
 * Who may do what:
 * - a photo is seen by anyone who may see the person (as the rest of their record);
 * - a CV is seen only by HR, Admin and the person themself, not by their manager;
 * - adding, replacing or removing either follows the rule for changing a person's details:
 *   HR and Admin, only an Admin for an HR or Admin account, and never one's own record unless
 *   one is the only HR or Admin in the company.
 *
 * Where the bytes are kept, MongoDB or an R2 bucket, is storage.ts's business; the record in
 * MongoDB says which. Every file is checked against its SHA-256 whenever it is read.
 */

const unsupported = (message: string) => new HttpError(415, message);
const tooLarge = (message: string) => new HttpError(413, message);

/* ---------- What a file really is ---------- */

export interface Picture {
  type: PhotoType;
  width: number;
  height: number;
}

/** Reads a JPEG's size from its frame header, walking the segments before it. */
function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    // Padding between segments.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // The start of the image data, or its end, before any frame header: not a picture to show.
    if (marker === 0xd9 || marker === 0xda) return null;
    // Frame headers (SOF0–SOF15), apart from the three markers in that range that are something else.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    }
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  return null;
}

/** Reads a WebP's size from whichever of its three kinds of header it has. */
function webpSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const chunk = bytes.toString('latin1', 12, 16);
  if (chunk === 'VP8X') return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (chunk === 'VP8 ') {
    if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (bytes[20] !== 0x2f) return null;
    const [b0, b1, b2, b3] = [bytes[21]!, bytes[22]!, bytes[23]!, bytes[24]!];
    return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
  }
  return null;
}

/** What kind of picture the bytes are, and its size, or null for anything else (an SVG, a page, a program). */
export function readPicture(bytes: Buffer): Picture | null {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const size = jpegSize(bytes);
    return size ? { type: 'image/jpeg', ...size } : null;
  }
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && bytes.toString('latin1', 12, 16) === 'IHDR') {
    return { type: 'image/png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 16 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    const size = webpSize(bytes);
    return size ? { type: 'image/webp', ...size } : null;
  }
  return null;
}

const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const utf16 = (text: string) => Buffer.from(text, 'utf16le');

/**
 * What kind of document the bytes are: a PDF, a Word document, or an older Word document.
 * Word files that carry macros (programs that run when opened) are refused. Null for anything
 * else, with the reason when there is one worth saying.
 */
export function readDocument(bytes: Buffer): { type: DocumentType } | { refused: string } | null {
  if (bytes.toString('latin1', 0, 5) === '%PDF-') return { type: 'application/pdf' };
  // A .docx is a zip whose parts are named in the clear.
  if (bytes.length > 30 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    if (!bytes.includes('[Content_Types].xml') || !bytes.includes('word/document.xml')) return null;
    if (bytes.includes('word/vbaProject.bin') || bytes.includes('macroEnabled')) return { refused: 'That Word document has macros in it. Save it as a plain .docx or as a PDF.' };
    return { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  }
  // A .doc is an OLE file holding a "WordDocument" stream; Excel and PowerPoint files are OLE too, without it.
  if (bytes.subarray(0, 8).equals(OLE_SIGNATURE)) {
    if (!bytes.includes(utf16('WordDocument'))) return null;
    if (bytes.includes(utf16('_VBA_PROJECT')) || bytes.includes(utf16('Macros'))) return { refused: 'That Word document has macros in it. Save it as a plain .docx or as a PDF.' };
    return { type: 'application/msword' };
  }
  return null;
}

/* ---------- Who may ---------- */

async function findAccount(id: string): Promise<Account> {
  const doc = await db().employees.findOne({ _id: id });
  if (!doc) throw notFound('That person does not exist.');
  return fromDoc<Account>(doc);
}

/** The person whose files the caller wants to change, if the caller may change their record. */
async function changeableAccount(ctx: RequestContext, id: string): Promise<{ target: Account; selfAdministered: boolean }> {
  if (!ctx.can('employees.manage')) throw forbidden('Your role cannot manage employees.');
  const target = await findAccount(id);
  const { selfAdministered } = await guardOwnRecord(ctx, [id]);
  const blocked = accountBlocker(ctx.employee, target);
  if (blocked) throw forbidden(blocked);
  return { target, selfAdministered };
}

/** Whether the caller may see the person's documents. Someone they may not see at all does not exist for them. */
async function assertMaySeeDocuments(ctx: RequestContext, id: string) {
  await assertInScope(ctx, id);
  if (ctx.employee.id !== id && !ctx.can('employees.viewAll')) throw forbidden('Only HR, Admin and the person themself can see their documents.');
}

const infoOf = (doc: Omit<EmployeeFileDoc, 'data' | 'objectKey'>): FileInfo => ({ name: doc.name, contentType: doc.contentType, size: doc.size, uploadedAt: doc.uploadedAt, uploadedBy: doc.uploadedBy });

const bytesOf = (data: Binary) => {
  const view = data.read(0, data.length());
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
};

function received(body: unknown, what: string): Buffer {
  if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest(`Choose ${what} to upload.`);
  return body;
}

const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/**
 * Deletes a file from the bucket that no record names any more (a replaced or removed one). If the
 * bucket cannot be reached, the key is listed in `file_leftovers` for `npm run files-to-r2` to
 * delete later: the person's request has succeeded, and a CV must not stay behind unnoticed.
 */
async function discard(objectKey: string | undefined) {
  if (!objectKey) return;
  const bucket = objectStore();
  try {
    if (!bucket) throw new Error('R2 is not set up on this server');
    await bucket.delete(objectKey);
  } catch {
    console.error(`[files] Could not delete ${objectKey} from the R2 bucket. It is listed in file_leftovers; npm run files-to-r2 deletes it.`);
    await db()
      .fileLeftovers.updateOne({ _id: objectKey }, { $setOnInsert: { at: clock.nowIso() } }, { upsert: true })
      .catch(() => undefined);
  }
}

async function store(kind: EmployeeFileKind, target: Account, ctx: RequestContext, file: { name: string; contentType: string; bytes: Buffer }): Promise<EmployeeFileDoc> {
  const version = newId('fil');
  const bucket = objectStore();
  // A new file gets a new key: the one it replaces stays readable until the record moves on.
  const objectKey = bucket ? objectKeyFor(target.id, kind, version) : undefined;
  // The bytes first, so that a record never names a file that is not there yet.
  if (bucket && objectKey) await bucket.put(objectKey, file.bytes, file.contentType);
  const doc: EmployeeFileDoc = {
    _id: employeeFileId(target.id, kind),
    employeeId: target.id,
    kind,
    version,
    name: file.name,
    contentType: file.contentType,
    size: file.bytes.length,
    sha256: sha256Of(file.bytes),
    ...(objectKey ? { objectKey } : { data: new Binary(file.bytes) }),
    uploadedAt: clock.nowIso(),
    uploadedBy: { id: ctx.employee.id, name: ctx.employee.name },
  };
  let replaced: Pick<EmployeeFileDoc, 'objectKey'> | null;
  try {
    replaced = await db().employeeFiles.findOneAndReplace({ _id: doc._id }, doc, { upsert: true, returnDocument: 'before', projection: { objectKey: 1 } });
  } catch (error) {
    await discard(objectKey);
    throw error;
  }
  // Each write removes exactly the file it replaced, so two uploads at once leave nothing behind.
  await discard(replaced?.objectKey);
  return doc;
}

/** A file's bytes, wherever they are kept, and only if they are still what was uploaded. */
async function bytesOfFile(doc: EmployeeFileDoc): Promise<Buffer> {
  let bytes: Buffer | null = null;
  if (doc.objectKey) {
    const bucket = objectStore();
    if (!bucket) {
      console.error(`[files] ${doc._id} is kept in the R2 bucket, and R2 is not set up on this server.`);
      throw new HttpError(503, 'This file is kept in file storage that this server is not set up to reach.');
    }
    bytes = await bucket.get(doc.objectKey);
  } else if (doc.data) {
    bytes = bytesOf(doc.data);
  }
  if (!bytes) {
    console.error(`[files] ${doc._id}: its bytes are missing.`);
    throw notFound('That file is missing. Upload it again.');
  }
  if (sha256Of(bytes) !== doc.sha256) {
    console.error(`[files] ${doc._id}: its bytes do not match the fingerprint taken when it was added. Not sent.`);
    throw new HttpError(500, 'That file is not the one that was uploaded, so it was not sent. Upload it again.');
  }
  return bytes;
}

/* ---------- Photos ---------- */

export async function savePhoto(ctx: RequestContext, id: string, body: unknown): Promise<{ photoVersion: string }> {
  const { target, selfAdministered } = await changeableAccount(ctx, id);
  const bytes = received(body, 'a picture');
  if (bytes.length > PHOTO_MAX_BYTES) throw tooLarge(`That picture is ${formatBytes(bytes.length)}. A photo can be at most ${formatBytes(PHOTO_MAX_BYTES)}.`);
  const picture = readPicture(bytes);
  if (!picture) throw unsupported('That file is not a JPEG, PNG or WebP picture.');
  if (picture.width < 16 || picture.height < 16) throw unprocessable('That picture is too small to be a photo.');
  if (picture.width > PHOTO_MAX_SIDE_PX || picture.height > PHOTO_MAX_SIDE_PX) throw unprocessable(`That picture is ${picture.width} × ${picture.height} pixels. A photo can be at most ${PHOTO_MAX_SIDE_PX} on each side.`);

  const extension = picture.type.split('/')[1]!.replace('jpeg', 'jpg');
  const doc = await store('photo', target, ctx, { name: `photo.${extension}`, contentType: picture.type, bytes });
  await db().employees.updateOne({ _id: id }, { $set: { photoVersion: doc.version, updatedAt: doc.uploadedAt } });
  await recordAudit(ctx, {
    action: 'employee.photo.changed',
    targetType: 'employee',
    targetId: id,
    employeeId: id,
    summary: `${target.photoVersion ? 'Changed' : 'Added'} ${target.name}'s profile photo.`,
    after: { type: picture.type, width: picture.width, height: picture.height, size: bytes.length },
    selfAdministered,
  });
  return { photoVersion: doc.version };
}

export async function removePhoto(ctx: RequestContext, id: string) {
  const { target, selfAdministered } = await changeableAccount(ctx, id);
  const existing = await db().employeeFiles.findOneAndDelete({ _id: employeeFileId(id, 'photo') }, { projection: { objectKey: 1 } });
  if (!existing && !target.photoVersion) throw notFound('They have no profile photo.');
  await discard(existing?.objectKey);
  await db().employees.updateOne({ _id: id }, { $unset: { photoVersion: '' }, $set: { updatedAt: clock.nowIso() } });
  await recordAudit(ctx, { action: 'employee.photo.removed', targetType: 'employee', targetId: id, employeeId: id, summary: `Removed ${target.name}'s profile photo.`, selfAdministered });
}

/** A person's photo, for anyone who may see them. */
export async function readPhoto(ctx: RequestContext, id: string): Promise<{ contentType: string; bytes: Buffer }> {
  await assertInScope(ctx, id);
  const doc = await db().employeeFiles.findOne({ _id: employeeFileId(id, 'photo') });
  if (!doc) throw notFound('They have no profile photo.');
  return { contentType: doc.contentType, bytes: await bytesOfFile(doc) };
}

/* ---------- CVs ---------- */

/** The name a CV is kept under: what it was called, with the extension that matches what it really is. */
export function cvName(rawName: string, type: DocumentType, personName: string): string {
  const extension = CV_TYPES[type].extension;
  const fallback = `CV - ${personName}`;
  const cleaned = cleanFileName(rawName, fallback);
  const dot = cleaned.lastIndexOf('.');
  const base = dot > 0 ? cleaned.slice(0, dot) : cleaned;
  return cleanFileName(`${base || fallback}.${extension}`, `${fallback}.${extension}`);
}

/**
 * The Content-Disposition of a download: the name in plain ASCII for old clients (accents
 * dropped, anything else replaced), and exactly, encoded, for every current browser.
 */
export function attachmentHeader(name: string): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const exact = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${exact}`;
}

/** The name the browser sent in the X-File-Name header, URL-encoded so it survives as a header. */
export function sentFileName(header: string | undefined): string {
  if (!header || header.length > 1000) return '';
  try {
    return decodeURIComponent(header);
  } catch {
    return '';
  }
}

/** The CV limit here: lower on Vercel, which takes at most 4.5 MB in one request. */
const cvMaxBytes = () => cvMaxBytesFor(config.vercel);

export async function documentsOf(ctx: RequestContext, id: string): Promise<DocumentsPayload> {
  await assertMaySeeDocuments(ctx, id);
  const cv = await db().employeeFiles.findOne({ _id: employeeFileId(id, 'cv') }, { projection: { data: 0, objectKey: 0 } });
  return { cv: cv ? infoOf(cv) : null, cvMaxBytes: cvMaxBytes() };
}

export async function saveCv(ctx: RequestContext, id: string, body: unknown, rawName: string): Promise<FileInfo> {
  const { target, selfAdministered } = await changeableAccount(ctx, id);
  const bytes = received(body, 'a CV');
  if (bytes.length > cvMaxBytes()) throw tooLarge(`That file is ${formatBytes(bytes.length)}. A CV can be at most ${formatBytes(cvMaxBytes())}.`);
  const found = readDocument(bytes);
  if (!found) throw unsupported('That file is not a PDF or a Word document. Save the CV as PDF or .docx and choose it again.');
  if ('refused' in found) throw unsupported(found.refused);

  const before = await db().employeeFiles.findOne({ _id: employeeFileId(id, 'cv') }, { projection: { name: 1 } });
  const doc = await store('cv', target, ctx, { name: cvName(rawName, found.type, target.name), contentType: found.type, bytes });
  await recordAudit(ctx, {
    action: 'employee.cv.uploaded',
    targetType: 'employee',
    targetId: id,
    employeeId: id,
    summary: `${before ? 'Replaced' : 'Added'} ${target.name}'s CV: ${doc.name} (${formatBytes(doc.size)}).`,
    before: before ? { name: before.name } : undefined,
    after: { name: doc.name, type: doc.contentType, size: doc.size, sha256: doc.sha256 },
    selfAdministered,
  });
  return infoOf(doc);
}

export async function removeCv(ctx: RequestContext, id: string) {
  const { target, selfAdministered } = await changeableAccount(ctx, id);
  const existing = await db().employeeFiles.findOneAndDelete({ _id: employeeFileId(id, 'cv') }, { projection: { name: 1, objectKey: 1 } });
  if (!existing) throw notFound('They have no CV.');
  await discard(existing.objectKey);
  await recordAudit(ctx, { action: 'employee.cv.removed', targetType: 'employee', targetId: id, employeeId: id, summary: `Removed ${target.name}'s CV (${existing.name}).`, before: { name: existing.name }, selfAdministered });
}

/** A CV to download. Someone else's being read is written in the audit log: it is personal. */
export async function readCv(ctx: RequestContext, id: string): Promise<{ name: string; contentType: string; bytes: Buffer }> {
  await assertMaySeeDocuments(ctx, id);
  const doc = await db().employeeFiles.findOne({ _id: employeeFileId(id, 'cv') });
  if (!doc) throw notFound('They have no CV.');
  const bytes = await bytesOfFile(doc);
  if (ctx.employee.id !== id) {
    const person = await db().employees.findOne({ _id: id }, { projection: { name: 1 } });
    await recordAudit(ctx, { action: 'employee.cv.downloaded', targetType: 'employee', targetId: id, employeeId: id, summary: `Downloaded ${person?.name ?? 'someone'}'s CV (${doc.name}).` });
  }
  return { name: doc.name, contentType: doc.contentType, bytes };
}

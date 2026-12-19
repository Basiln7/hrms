/*
 * Moves the photos and CVs kept in MongoDB into the R2 bucket, and deletes from the bucket the
 * old files nothing uses any more that could not be deleted at the time (file_leftovers).
 * Safe to run again, and while people are using the HRMS. Nothing is taken out of MongoDB until
 * the bucket has given the same bytes back.
 *
 *   npm run files-to-r2                       with the settings in backend/.env
 *   npm run files-to-r2 -- --env <file>       with the settings in another file (the live ones, say)
 */
import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';

const args = process.argv.slice(2);
const envAt = args.indexOf('--env');
const envFile = envAt >= 0 ? args[envAt + 1] : undefined;
// The settings file is read before anything reads the settings. A relative path is from the
// folder the command was typed in, not from backend/ where npm runs it.
if (envFile) process.loadEnvFile(isAbsolute(envFile) ? envFile : resolve(process.env.INIT_CWD ?? process.cwd(), envFile));

const { formatBytes } = await import('@delta-hrms/shared');
const { config } = await import('../config');
const { connect, db, disconnect } = await import('../db');
const { readMongoAddress } = await import('../production');
const { objectKeyFor, objectStore } = await import('../storage');

const say = (line: string) => process.stdout.write(`${line}\n`);
const warn = (line: string) => process.stderr.write(`[files-to-r2] ${line}\n`);
const sha256Of = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

const bucket = objectStore();
if (!bucket) {
  warn('R2 is not set up: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET first (docs/deploy-vercel.md).');
  process.exit(1);
}

say(`Database "${config.dbName}" ${readMongoAddress(config.mongoUri).local ? 'on this machine' : 'on another machine'}; ${bucket.description}.`);
await connect(config.mongoUri, config.dbName);

let moved = 0;
let movedBytes = 0;
let changedMeanwhile = 0;
let failed = 0;

try {
  // One at a time: each is a few MB at most, and only one is ever held in memory.
  for await (const file of db().employeeFiles.find({ data: { $exists: true } })) {
    const view = file.data!.read(0, file.data!.length());
    const bytes = Buffer.from(view.buffer, view.byteOffset, view.byteLength);
    if (sha256Of(bytes) !== file.sha256) {
      warn(`${file._id}: its bytes do not match the fingerprint taken when it was added. Left in MongoDB; upload it again.`);
      failed += 1;
      continue;
    }
    const key = objectKeyFor(file.employeeId, file.kind, file.version);
    try {
      await bucket.put(key, bytes, file.contentType);
      const back = await bucket.get(key);
      if (!back || sha256Of(back) !== file.sha256) throw new Error('the bucket did not give the same bytes back');
    } catch (error) {
      warn(`${file._id}: could not be copied to the bucket (${error instanceof Error ? error.message : 'unknown error'}). Left in MongoDB.`);
      failed += 1;
      continue;
    }
    // Only the very file that was copied: if it was replaced or removed meanwhile, the copy goes.
    const { modifiedCount } = await db().employeeFiles.updateOne({ _id: file._id, version: file.version, data: { $exists: true } }, { $set: { objectKey: key }, $unset: { data: '' } });
    if (modifiedCount === 0) {
      changedMeanwhile += 1;
      await bucket.delete(key).catch(() => undefined);
      continue;
    }
    moved += 1;
    movedBytes += file.size;
  }

  let deleted = 0;
  for await (const leftover of db().fileLeftovers.find()) {
    try {
      await bucket.delete(leftover._id);
      await db().fileLeftovers.deleteOne({ _id: leftover._id });
      deleted += 1;
    } catch {
      warn(`${leftover._id}: still could not be deleted from the bucket. Try again later.`);
      failed += 1;
    }
  }

  say(`Moved ${moved} ${moved === 1 ? 'file' : 'files'} (${formatBytes(movedBytes)}) to the bucket.`);
  if (changedMeanwhile > 0) say(`${changedMeanwhile} changed while this ran and ${changedMeanwhile === 1 ? 'was' : 'were'} left as ${changedMeanwhile === 1 ? 'it is' : 'they are'}: run it again.`);
  if (deleted > 0) say(`Deleted ${deleted} old ${deleted === 1 ? 'file' : 'files'} from the bucket that nothing uses any more.`);
  const left = await db().employeeFiles.countDocuments({ data: { $exists: true } });
  say(left === 0 ? 'Every photo and CV is in the bucket now.' : `${left} still in MongoDB.`);
} finally {
  await disconnect();
}
if (failed > 0) process.exit(1);

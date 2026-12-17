/*
 * Creates the company and its first Admin, once, from the command line. The web app has no
 * setup page: it only signs people in.
 *
 *   npm run create-admin                          asks for everything (the password is not shown)
 *   npm run create-admin -- --env <file>          takes MONGODB_URI (and MONGODB_DB) from a file
 *   npm run create-admin -- --name "Anita Menon" --email anita@anyitems.com
 *                                                  answers given ahead; the rest is asked
 *
 * Without a terminal (in a script), --name and --email are needed and the password is read
 * from the first line of the input. A password is never taken as an argument: it would stay in
 * the shell's history.
 */
import { isAbsolute, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

// The settings file is read before anything reads the settings. A relative path is from the
// folder the command was typed in, not from backend/ where npm runs it.
const envFile = option('--env');
if (envFile) process.loadEnvFile(isAbsolute(envFile) ? envFile : resolve(process.env.INIT_CWD ?? process.cwd(), envFile));

const { ZodError } = await import('zod');
const { config } = await import('../config');
const { connect, db, disconnect } = await import('../db');
const { HttpError } = await import('../http/errors');
const { readMongoAddress } = await import('../production');
const { createFirstAdmin, FIRST_ADMIN_TAKEN } = await import('../services/setup');

const say = (line: string) => process.stdout.write(`${line}\n`);
const fail = (line: string): never => {
  process.stderr.write(`[create-admin] ${line}\n`);
  process.exit(1);
};

/** Ctrl+C while a password is being typed. */
class Stopped extends Error {}

/** Reads a line without showing what is typed. */
function askHidden(prompt: string): Promise<string> {
  const input = process.stdin;
  process.stdout.write(prompt);
  input.setRawMode(true);
  input.resume();
  input.setEncoding('utf8');
  let value = '';
  return new Promise((done, cancel) => {
    const finish = () => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      process.stdout.write('\n');
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          finish();
          done(value);
          return;
        }
        if (ch === '\u0003') {
          finish();
          cancel(new Stopped());
          return;
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    input.on('data', onData);
  });
}

/** The first line of the input, for a run without a terminal. */
async function firstLineOfInput(): Promise<string> {
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    lines.close();
    return line;
  }
  return '';
}

// Which database, said without the address: it may carry a password.
const where = readMongoAddress(config.mongoUri).local ? 'on this machine' : 'on another machine';
say(`Database "${config.dbName}" ${where}.`);

try {
  await connect(config.mongoUri, config.dbName);
} catch (error) {
  fail(`Could not reach MongoDB (${error instanceof Error ? error.name : 'unknown error'}). Is MONGODB_URI right, and may this machine connect to it?`);
}

try {
  // Said before asking anything, so nobody types a password for nothing.
  if ((await db().employees.estimatedDocumentCount()) > 0) fail(FIRST_ADMIN_TAKEN);

  const terminal = Boolean(process.stdin.isTTY);
  let answers: { companyName: string; timeZone: string; name: string; email: string; password: string };
  if (terminal) {
    const prompts = createInterface({ input: process.stdin, output: process.stdout });
    const ask = async (question: string, given: string | undefined, fallback?: string) => {
      if (given !== undefined) return given;
      const answer = (await prompts.question(fallback ? `${question} [${fallback}]: ` : `${question}: `)).trim();
      return answer || fallback || '';
    };
    const companyName = await ask('Company name', option('--company'), 'Any Items');
    const timeZone = await ask('Company time zone', option('--time-zone'), 'Asia/Kolkata');
    const name = await ask('Your name', option('--name'));
    const email = await ask('Work email', option('--email'));
    prompts.close();
    const password = await askHidden('Password (at least 8 characters): ');
    if ((await askHidden('The same password again: ')) !== password) fail('The two passwords are not the same. Nothing was created.');
    answers = { companyName, timeZone, name, email, password };
  } else {
    const name = option('--name');
    const email = option('--email');
    if (!name || !email) fail('Without a terminal, give --name and --email, and the password on the first line of the input.');
    answers = { companyName: option('--company') ?? 'Any Items', timeZone: option('--time-zone') ?? 'Asia/Kolkata', name: name!, email: email!, password: await firstLineOfInput() };
  }

  const admin = await createFirstAdmin(answers);
  say(`Created ${admin.company.name} (${admin.company.timeZone}) and its first Admin: ${admin.name}, ${admin.email}, ${admin.code}.`);
  say('Open the web app and sign in with that email and the password you chose. Add everyone else from Employees.');
} catch (error) {
  // Ctrl+C: at the password (Stopped), or at a question (readline's AbortError).
  if (error instanceof Stopped || (error as { code?: string } | null)?.code === 'ABORT_ERR') fail('Stopped. Nothing was created.');
  if (error instanceof ZodError) fail(`Nothing was created. ${[...new Set(error.issues.map((issue) => issue.message))].join(' ')}`);
  if (error instanceof HttpError) fail(error.status === 409 ? error.message : `Nothing was created. ${error.message}`);
  throw error;
} finally {
  await disconnect();
}

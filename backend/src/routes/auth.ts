import { Router } from 'express';
import { z } from 'zod';
import { DUMMY_HASH, verifyPassword } from '../auth/passwords';
import { createSession, destroySession, findSession, SESSION_COOKIE } from '../auth/sessions';
import { clock } from '../clock';
import { db } from '../db';
import { forbidden, unauthorized } from '../http/errors';
import { email } from '../http/schemas';
import { loginLimiter } from '../http/security';

/**
 * The only routes that work without being signed in. Everything else is behind `authenticate`
 * (see app.ts). There is no setup page: the first Admin is created with `npm run create-admin`.
 */
export const publicRoutes = Router();

publicRoutes.post('/auth/login', async (req, res) => {
  const input = z.strictObject({ email, password: z.string().max(200), remember: z.boolean().default(true) }).parse(req.body);
  const key = `${req.ip}|${input.email}`;
  await loginLimiter.attempt(key);

  const doc = await db().employees.findOne({ email: input.email });
  // Always run the slow comparison, so an unknown email takes as long as a wrong password.
  const matches = await verifyPassword(input.password, doc?.passwordHash ?? DUMMY_HASH);
  if (!doc || !matches) throw unauthorized('That email and password do not match an account.');
  if (doc.status === 'inactive') throw forbidden('This account has been deactivated. Ask HR to restore access.');

  await loginLimiter.succeed(key);
  // First sign-in turns an invited account into an active one.
  await db().employees.updateOne({ _id: doc._id }, { $set: { status: 'active', lastLoginAt: clock.nowIso() } });
  await createSession(res, doc._id, input.remember);
  res.status(204).end();
});

publicRoutes.post('/auth/logout', async (req, res) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  const session = typeof token === 'string' && token ? await findSession(token) : null;
  if (session) await destroySession(res, session._id);
  res.status(204).end();
});

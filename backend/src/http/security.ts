import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { config } from '../config';
import { db, isDuplicateKey } from '../db';
import { forbidden, tooManyRequests } from './errors';
import { PROXY_SECRET_HEADER } from './headers';

/**
 * Cross-site request forgery guard. The session is a cookie, so a page on another site
 * could otherwise make the browser send state-changing requests. Browsers always send an
 * Origin header on those; we only accept our own.
 */
export function sameOriginOnly(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const origin = req.get('origin');
  // No Origin header means this is not a browser page (curl, a script, a server-side job).
  if (!origin) return next();
  const self = `${req.protocol}://${req.get('host')}`;
  if (origin === self || config.webOrigins.includes(origin)) return next();
  throw forbidden('This request came from a site that is not allowed.');
}

/**
 * Answers only requests that came through the web app's host (Vercel), which adds the secret to
 * each one it forwards (docs/deploy-vps.md). Anyone reaching this server's own address directly
 * is refused before anything else is read: a caller there could also claim any visitor address
 * in the forwarded headers, and with it start a fresh count of sign-in attempts on every try.
 * The two digests are compared in constant time, so the answer's timing gives the secret away
 * no faster than guessing it.
 */
export function forwardedOnly(secret: string) {
  const expected = createHash('sha256').update(secret).digest();
  return (req: Request, _res: Response, next: NextFunction) => {
    const given = createHash('sha256').update(req.get(PROXY_SECRET_HEADER) ?? '').digest();
    if (timingSafeEqual(given, expected)) return next();
    throw forbidden('This API answers only through the HRMS’s web address.', 'not_forwarded');
  };
}

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

/** The stored name of a count: a digest, so the collection holds no email or address. */
const attemptId = (key: string) => createHash('sha256').update(key).digest('hex');

/**
 * Counts one attempt and returns the count in the current window. One write: a window that is
 * over starts again at 1, and two attempts at the same moment are both counted. Two first
 * attempts can race to create the count; the loser of that race simply counts again.
 */
async function countAttempt(key: string): Promise<number> {
  const now = new Date();
  const open = { $gt: ['$resetAt', now] };
  for (let round = 0; ; round += 1) {
    try {
      const doc = await db().loginAttempts.findOneAndUpdate(
        { _id: attemptId(key) },
        [{ $set: { count: { $cond: [open, { $add: ['$count', 1] }, 1] }, resetAt: { $cond: [open, '$resetAt', new Date(now.getTime() + WINDOW_MS)] } } }],
        { upsert: true, returnDocument: 'after' },
      );
      return doc?.count ?? 1;
    } catch (error) {
      if (round > 0 || !isDuplicateKey(error)) throw error;
    }
  }
}

/**
 * Slows down password guessing: ten tries per address and email, then a 15-minute wait. A
 * successful sign-in clears the count. The same limit, counted per person, guards the
 * "current password" asked for when changing it.
 *
 * Each attempt is counted when it arrives, before the (deliberately slow) password check.
 * Counting only after a wrong answer would let a burst of parallel guesses all be checked
 * before the first one was recorded.
 *
 * The counts are kept in MongoDB, so the limit holds however many copies of the server are
 * running: several servers behind a load balancer, or the many short-lived instances of a
 * serverless deployment, where a count kept in memory would start again on every new instance.
 */
export const loginLimiter = {
  /** Records an attempt, or refuses it when this key has used up its tries. */
  async attempt(key: string) {
    if ((await countAttempt(key)) > MAX_ATTEMPTS) throw tooManyRequests('Too many sign-in attempts. Please wait a few minutes and try again.');
  },
  async succeed(key: string) {
    await db().loginAttempts.deleteOne({ _id: attemptId(key) });
  },
};

import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * One shared password (`APP_PASSWORD`) in front of the whole app.
 *
 * Signing in sets a cookie holding an expiry time and its signature. The signing key is
 * derived from the password, so nothing is stored on the server, any instance can check
 * the cookie, and changing the password signs everyone out.
 */

export const SESSION_COOKIE = 'form-filler-session';
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** Nothing limits the number of guesses, so the password has to be long enough. */
export const MIN_PASSWORD_LENGTH = 12;

/**
 * `open`: no password set during local development, so no login.
 * `misconfigured`: a production server with a missing or short password. Nobody gets in.
 */
export type AuthMode = 'password' | 'open' | 'misconfigured';

export function authMode(): AuthMode {
  const password = process.env.APP_PASSWORD ?? '';
  if (password.length >= MIN_PASSWORD_LENGTH) return 'password';
  return password === '' && process.env.NODE_ENV !== 'production' ? 'open' : 'misconfigured';
}

export function isCorrectPassword(candidate: string): boolean {
  if (authMode() !== 'password') return false;
  return timingSafeEqual(sha256(candidate), sha256(process.env.APP_PASSWORD!));
}

export function createSession(now = Date.now()): string {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${sign(expires)}`;
}

/** Whether a request carrying this session cookie may use the app. */
export function isAllowed(cookie: string | undefined, now = Date.now()): boolean {
  const mode = authMode();
  if (mode !== 'password') return mode === 'open';

  const [expires, signature, ...rest] = (cookie ?? '').split('.');
  if (!expires || !signature || rest.length > 0) return false;
  if (!timingSafeEqual(sha256(signature), sha256(sign(expires)))) return false;
  return Number(expires) > now;
}

let cachedKey: Buffer | undefined;

function sign(value: string): string {
  // Slow to derive on purpose: a stolen cookie shouldn't make the password easy to guess.
  cachedKey ??= scryptSync(process.env.APP_PASSWORD!, 'form-filler-session', 32);
  return createHmac('sha256', cachedKey).update(value).digest('base64url');
}

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

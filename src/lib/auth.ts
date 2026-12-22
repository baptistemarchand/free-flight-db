/**
 * Email and password sign-in, and sessions. Worker side only.
 *
 * The password is chosen after clicking a link sent to the address, never before: with the
 * password asked at sign-up, someone could sign up with another person's address and know
 * the password of the account that person then confirms. It also makes a sign-up and a
 * forgotten password the same flow.
 */
import { scrypt, timingSafeEqual } from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import type { D1Database } from '@cloudflare/workers-types';
import { b64url, fromB64url } from '$lib/b64url';
import { createSession, deleteSession, getSessionUser, hitRateLimit } from '$lib/db';

export const SESSION_COOKIE = 'session';
/** Chrome caps a cookie's lifetime at 400 days. */
export const SESSION_TTL_S = 365 * 86400;

export const PASSWORD_MIN = 10;
/** Bounds the work an oversized field can cost. */
export const PASSWORD_MAX = 200;

/** One of OWASP's equivalent scrypt settings, picked for its memory: 16 MB of the Worker's 128. */
const SCRYPT = { N: 2 ** 14, r: 8, p: 5 };
const HASH_BYTES = 32;

export function nowS(): number {
  return Math.floor(Date.now() / 1000);
}

/** Random base64url string: session and email link tokens. */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** A new account id. 128 bits, so a collision is not a concern. */
export function newUserId(): string {
  return randomToken(16);
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The address as stored and compared, null when it can't be one. The link is the real check. */
export function normalizeEmail(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const email = v.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@<>",;:()[\]\\]+@[^\s@<>",;:()[\]\\]+\.[^\s@<>",;:()[\]\\.]+$/.test(email)
    ? email
    : null;
}

/** Why a new password is refused, null when it is fine. Length only, as NIST recommends. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN)
    return `Use at least ${PASSWORD_MIN} characters for the password.`;
  if (password.length > PASSWORD_MAX) return `Use at most ${PASSWORD_MAX} characters for the password.`;
  return null;
}

function derive(password: string, salt: Uint8Array, p: typeof SCRYPT): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    // NFKC: the same accented password can be typed as different code points.
    scrypt(password.normalize('NFKC'), salt, HASH_BYTES, { ...p, maxmem: 64 * 1024 * 1024 }, (e, key) =>
      e ? reject(e) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const { N, r, p } = SCRYPT;
  return `scrypt$${N}$${r}$${p}$${b64url(salt)}$${b64url(await derive(password, salt, SCRYPT))}`;
}

/**
 * Check a password. Without a stored hash it does the same work and fails, so that the
 * answer's timing doesn't tell whether an address has an account.
 */
export async function verifyPassword(password: unknown, stored: string | null | undefined): Promise<boolean> {
  if (typeof password !== 'string' || password.length > PASSWORD_MAX) return false;
  const [scheme, N, r, p, salt, hash] = (stored ?? '').split('$');
  const saltBytes = fromB64url(salt ?? '');
  const hashBytes = fromB64url(hash ?? '');
  if (scheme !== 'scrypt' || !saltBytes || hashBytes?.length !== HASH_BYTES) {
    await derive(password, new Uint8Array(16), SCRYPT);
    return false;
  }
  return timingSafeEqual(await derive(password, saltBytes, { N: Number(N), r: Number(r), p: Number(p) }), hashBytes);
}

/** Count an attempt against each limit; false once any is exceeded. Keys are hashed before they are stored. */
async function withinLimits(db: D1Database, limits: { key: string; max: number; windowS: number }[]): Promise<boolean> {
  const counts = await Promise.all(
    limits.map(async (l) => hitRateLimit(db, await sha256Hex(l.key), l.windowS, nowS())),
  );
  return counts.every((count, i) => count <= limits[i].max);
}

/**
 * Before each password check. The tight limit covers one address from one IP, so that a
 * stranger's guesses don't lock the owner out; the loose ones slow down guessing spread over
 * many addresses or many IPs. A link by email still opens the account past them.
 */
export function allowSignIn(db: D1Database, email: string, ip: string): Promise<boolean> {
  return withinLimits(db, [
    { key: `login|${ip}|${email}`, max: 10, windowS: 15 * 60 },
    { key: `login-ip|${ip}`, max: 50, windowS: 15 * 60 },
    { key: `login-email|${email}`, max: 100, windowS: 3600 },
  ]);
}

/** Before each email: anyone can type anyone's address. */
export function allowEmail(db: D1Database, email: string, ip: string): Promise<boolean> {
  return withinLimits(db, [
    { key: `mail-ip|${ip}`, max: 10, windowS: 3600 },
    { key: `mail|${email}`, max: 3, windowS: 3600 },
  ]);
}

/** Sign the browser in: a random token in the cookie, its hash in D1. */
export async function startSession(cookies: Cookies, db: D1Database, userId: string): Promise<void> {
  const token = randomToken();
  const now = nowS();
  await createSession(db, await sha256Hex(token), userId, now, now + SESSION_TTL_S);
  // httpOnly, secure (but on http://localhost) and the path are SvelteKit's defaults or
  // required; SameSite=Lax keeps the cookie off cross-site POSTs.
  cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL_S });
}

/** The account the request's cookie belongs to, clearing a cookie that no longer opens a session. */
export async function sessionUser(cookies: Cookies, db: D1Database): Promise<string | null> {
  const token = cookies.get(SESSION_COOKIE);
  if (!token) return null;
  const userId = await getSessionUser(db, await sha256Hex(token), nowS());
  if (!userId) cookies.delete(SESSION_COOKIE, { path: '/' });
  return userId;
}

export async function endSession(cookies: Cookies, db: D1Database): Promise<void> {
  const token = cookies.get(SESSION_COOKIE);
  if (token) await deleteSession(db, await sha256Hex(token));
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

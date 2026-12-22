import type { D1Database } from '@cloudflare/workers-types';
import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { deleteUserFlights } from '$lib/account';
import {
  allowEmail,
  allowSignIn,
  endSession,
  hashPassword,
  normalizeEmail,
  passwordProblem,
  SESSION_COOKIE,
  startSession,
  verifyPassword,
} from '$lib/auth';
import { coarsenTimes, deleteUser, getUser, getUserByEmail, getUserFlights, logAction, setPassword } from '$lib/db';
import { FLIGHT_ID_RE } from '$lib/flight-id';
import { sendEmailChangeLink } from '$lib/mail';

export const load: PageServerLoad = async ({ locals, platform, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  if (!locals.user) return { account: null };
  if (!platform?.env) throw error(503, 'Database unavailable');
  const db = platform.env.DB;
  const id = locals.user.id;
  const [user, flights] = await Promise.all([getUser(db, id), getUserFlights(db, id)]);
  if (!user) return { account: null };
  return { account: { createdAt: user.created_at, email: user.email, flights: flights.map(coarsenTimes) } };
};

const TOO_MANY_SIGN_INS = 'Too many attempts. Try again later, or use "Forgot your password?".';

/** Asked again before a change that could take the account over from a browser left signed in. */
async function checkCurrentPassword(db: D1Database, userId: string, password: unknown, ip: string) {
  const user = await getUser(db, userId);
  if (!user?.email || !(await allowSignIn(db, user.email, ip))) return fail(429, { error: TOO_MANY_SIGN_INS });
  if (!(await verifyPassword(password, user.password_hash)))
    return fail(400, { error: 'The current password is wrong.' });
  return null;
}

export const actions: Actions = {
  login: async ({ request, platform, cookies, getClientAddress }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    const db = platform.env.DB;
    const data = await request.formData();
    const typed = data.get('email');
    const refill = typeof typed === 'string' ? typed : '';
    const email = normalizeEmail(typed);
    if (!email) return fail(400, { error: 'Enter a valid email address.', email: refill });
    if (!(await allowSignIn(db, email, getClientAddress())))
      return fail(429, { error: TOO_MANY_SIGN_INS, email: refill });
    const user = await getUserByEmail(db, email);
    // Checked even without an account, for the timing (see verifyPassword).
    const ok = await verifyPassword(data.get('password'), user?.password_hash);
    if (!user || !ok) return fail(400, { error: 'Wrong email or password.', email: refill });
    await startSession(cookies, db, user.id);
    throw redirect(303, '/account');
  },

  logout: async ({ platform, cookies }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    await endSession(cookies, platform.env.DB);
    throw redirect(303, '/account');
  },

  deleteFlight: async ({ request, platform, locals }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !FLIGHT_ID_RE.test(id)) return fail(400, { error: 'Unknown flight.' });
    const { deleted } = await deleteUserFlights(platform.env, locals.user.id, [id]);
    if (deleted === 0) return fail(404, { error: 'This flight is not in your account.' });
    return { deleted };
  },

  deleteAllFlights: async ({ platform, locals }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    // One batch per request: the page posts again while `more` is true.
    const { deleted, more } = await deleteUserFlights(platform.env, locals.user.id, null);
    return { deletedAll: deleted, more };
  },

  changePassword: async ({ request, platform, locals, cookies, getClientAddress }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    const db = platform.env.DB;
    const data = await request.formData();
    const password = data.get('password');
    const problem = passwordProblem(password);
    if (problem) return fail(400, { error: problem });
    const refused = await checkCurrentPassword(db, locals.user.id, data.get('current'), getClientAddress());
    if (refused) return refused;
    await setPassword(db, locals.user.id, await hashPassword(password as string));
    // That closed every session, this browser's included.
    await startSession(cookies, db, locals.user.id);
    return { passwordChanged: true };
  },

  changeEmail: async ({ request, platform, locals, url, getClientAddress }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    const db = platform.env.DB;
    const data = await request.formData();
    const email = normalizeEmail(data.get('email'));
    if (!email) return fail(400, { error: 'Enter a valid email address.' });
    const refused = await checkCurrentPassword(db, locals.user.id, data.get('current'), getClientAddress());
    if (refused) return refused;
    if (!(await allowEmail(db, email, getClientAddress())))
      return fail(429, { error: 'Too many emails asked for. Try again in an hour.' });
    try {
      await sendEmailChangeLink(platform.env, url.origin, email, locals.user.id);
    } catch (e) {
      console.error('Address link not sent', e);
      return fail(502, { error: "The email couldn't be sent. Try again later." });
    }
    return { emailSentTo: email };
  },

  deleteAccount: async ({ platform, locals, cookies }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    await deleteUser(platform.env.DB, locals.user.id);
    await logAction(platform.env.DB, 'ACCOUNT_DELETE', {});
    cookies.delete(SESSION_COOKIE, { path: '/' });
    throw redirect(303, '/account');
  },
};

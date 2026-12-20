import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { deleteUserFlights } from '$lib/account';
import { endSession, SESSION_COOKIE } from '$lib/auth';
import { coarsenTimes, deletePasskey, deleteUser, getUser, getUserFlights, listPasskeys, logAction } from '$lib/db';
import { FLIGHT_ID_RE } from '$lib/flight-id';

export const load: PageServerLoad = async ({ locals, platform, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  if (!locals.user) return { account: null };
  if (!platform?.env) throw error(503, 'Database unavailable');
  const db = platform.env.DB;
  const id = locals.user.id;
  const [user, flights, passkeys] = await Promise.all([getUser(db, id), getUserFlights(db, id), listPasskeys(db, id)]);
  if (!user) return { account: null };
  return { account: { createdAt: user.created_at, flights: flights.map(coarsenTimes), passkeys } };
};

export const actions: Actions = {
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

  deletePasskey: async ({ request, platform, locals }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    const id = (await request.formData()).get('id');
    if (typeof id !== 'string' || !(await deletePasskey(platform.env.DB, locals.user.id, id))) {
      return fail(400, { error: 'Keep at least one passkey, or delete the account.' });
    }
    return { passkeyDeleted: true };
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

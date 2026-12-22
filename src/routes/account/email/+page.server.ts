import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { nowS, sha256Hex } from '$lib/auth';
import { findEmailToken, getUser, setUserEmail, takeEmailToken } from '$lib/db';
import { sendEmailChangedNotice } from '$lib/mail';

/**
 * Where the link confirming a new address lands. It works only while signed in to the account
 * that asked: otherwise a pilot tricked into clicking would give their address to a
 * stranger's account.
 */
export const load: PageServerLoad = async ({ url, platform, locals, setHeaders }) => {
  // Same headers as /account/password, for the same reasons.
  setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin' });
  if (!platform?.env) throw error(503, 'Database unavailable');
  if (!locals.user) return { signedIn: false, email: null };
  const hash = await sha256Hex(url.searchParams.get('token') ?? '');
  const token = await findEmailToken(platform.env.DB, hash, 'email', nowS());
  return { signedIn: true, email: token?.user_id === locals.user.id ? token.email : null };
};

export const actions: Actions = {
  default: async ({ url, platform, locals }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!locals.user) return fail(401, { error: 'Sign in first.' });
    const db = platform.env.DB;
    const hash = await sha256Hex(url.searchParams.get('token') ?? '');
    const found = await findEmailToken(db, hash, 'email', nowS());
    const token = found?.user_id === locals.user.id ? await takeEmailToken(db, hash, 'email', nowS()) : null;
    if (!token) return fail(400, { error: 'This link has expired or was already used.' });
    const old = (await getUser(db, locals.user.id))?.email;
    if (!(await setUserEmail(db, locals.user.id, token.email)))
      return fail(409, { error: 'This address already has an account.' });
    if (old) await sendEmailChangedNotice(platform.env, old).catch((e) => console.error('Notice not sent', e));
    throw redirect(303, '/account');
  },
};

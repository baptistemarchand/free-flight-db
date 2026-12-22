import { error, fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { hashPassword, newUserId, nowS, passwordProblem, sha256Hex, startSession } from '$lib/auth';
import { createUser, findEmailToken, getUserByEmail, setPassword, takeEmailToken } from '$lib/db';

const EXPIRED = 'This link has expired or was already used. Ask for a new one.';

/** Where the link of an email lands. Opening it uses nothing up, only choosing the password does. */
export const load: PageServerLoad = async ({ url, platform, setHeaders }) => {
  // The token is in the URL: no cache, and no referrer to other sites. Not `no-referrer`,
  // which makes browsers post `Origin: null`, refused by SvelteKit's CSRF check.
  setHeaders({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'same-origin' });
  if (!platform?.env) throw error(503, 'Database unavailable');
  const hash = await sha256Hex(url.searchParams.get('token') ?? '');
  const token = await findEmailToken(platform.env.DB, hash, 'password', nowS());
  return { email: token?.email ?? null };
};

export const actions: Actions = {
  default: async ({ request, url, platform, cookies }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    const db = platform.env.DB;
    const password = (await request.formData()).get('password');
    const problem = passwordProblem(password);
    // Before the token is taken, so that a refused password doesn't use the link up.
    if (problem) return fail(400, { error: problem });

    const hash = await sha256Hex(url.searchParams.get('token') ?? '');
    const token = await takeEmailToken(db, hash, 'password', nowS());
    if (!token) return fail(400, { error: EXPIRED });

    const passwordHash = await hashPassword(password as string);
    const existing = await getUserByEmail(db, token.email);
    const id = existing?.id ?? newUserId();
    if (existing) await setPassword(db, id, passwordHash);
    else if (!(await createUser(db, { id, email: token.email, passwordHash }, nowS())))
      return fail(409, { error: EXPIRED });
    await startSession(cookies, db, id);
    throw redirect(303, '/account');
  },
};

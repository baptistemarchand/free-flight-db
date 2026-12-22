import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { allowEmail, normalizeEmail } from '$lib/auth';
import { sendPasswordLink } from '$lib/mail';

/** Ask for a link to choose a password: a new account, or a forgotten password with `?reset`. */
export const load: PageServerLoad = ({ url, setHeaders }) => {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  return { reset: url.searchParams.has('reset') };
};

export const actions: Actions = {
  default: async ({ request, platform, url, getClientAddress }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.', email: '' });
    const typed = (await request.formData()).get('email');
    const email = normalizeEmail(typed);
    const refill = typeof typed === 'string' ? typed : '';
    if (!email) return fail(400, { error: 'Enter a valid email address.', email: refill });
    if (!(await allowEmail(platform.env.DB, email, getClientAddress())))
      return fail(429, { error: 'Too many emails asked for. Try again in an hour.', email: refill });
    try {
      await sendPasswordLink(platform.env, url.origin, email);
    } catch (e) {
      console.error('Password link not sent', e);
      return fail(502, { error: "The email couldn't be sent. Try again later.", email: refill });
    }
    return { sentTo: email };
  },
};

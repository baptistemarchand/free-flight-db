import type { Handle } from '@sveltejs/kit';
import { sessionUser } from '$lib/auth';

/** Reads D1 only when the request carries a session cookie, so signed-out visitors cost nothing. */
export const handle: Handle = async ({ event, resolve }) => {
  const db = event.platform?.env?.DB;
  const userId = db ? await sessionUser(event.cookies, db) : null;
  event.locals.user = userId ? { id: userId } : null;
  return resolve(event);
};

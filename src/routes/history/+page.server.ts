import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getHistory, HISTORY_LIMIT } from '$lib/db';

/** Hidden: linked from nowhere, disallowed in robots.txt, noindex. Not a secret either. */
export const load: PageServerLoad = async ({ platform }) => {
  if (!platform?.env) throw error(503, 'Database unavailable');
  return { entries: await getHistory(platform.env.DB), limit: HISTORY_LIMIT };
};

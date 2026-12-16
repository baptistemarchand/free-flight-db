import type { PageServerLoad } from './$types';
import { getDumpLink } from '$lib/dump';

export const load: PageServerLoad = async ({ platform, setHeaders }) => {
  // The zip only changes when scripts/dump.ts is run by hand.
  setHeaders({ 'Cache-Control': 'public, max-age=300' });

  return { dump: await getDumpLink(platform?.env) };
};

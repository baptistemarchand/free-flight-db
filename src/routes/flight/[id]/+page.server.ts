import { error, fail, redirect } from '@sveltejs/kit';
import { dev } from '$app/environment';
import type { Actions, PageServerLoad } from './$types';
import { deleteUserFlights } from '$lib/account';
import { getFlight, getGliders, isFlightOwner, logAction, reportSuspicious, setFlightGlider } from '$lib/db';
import { FLIGHT_ID_RE } from '$lib/flight-id';
import { parseRoutePoints } from '$lib/xc-route';

export const load: PageServerLoad = async ({ params, platform, locals }) => {
  if (!platform?.env) throw error(503, 'Database unavailable');
  if (!FLIGHT_ID_RE.test(params.id)) throw error(404, 'Not found');

  const row = await getFlight(platform.env.DB, params.id);
  if (!row) throw error(404, 'Flight not found');
  const { route_xcontest_points, ...flight } = row;

  // In production, link straight to the R2 public domain (no Worker cost). In dev the
  // file lives only in local Miniflare R2 (not the cloud bucket the public URL points
  // at), so always use the /f/[id] route that streams from the binding — otherwise both
  // the download link and the client-side map fetch 404. `dev` is the reliable signal:
  // R2_PUBLIC_URL is set unconditionally in wrangler.toml [vars], including under vite dev.
  const base = platform.env.R2_PUBLIC_URL?.replace(/\/$/, '');
  const downloadUrl = base && !dev ? `${base}/${flight.id}.igc` : `/f/${flight.id}`;

  // The map track is fetched from `downloadUrl` and parsed in the browser (see
  // +page.svelte). The worker deliberately does NOT read/parse the .igc here — that
  // re-parse ran on every detail view and was the app's heaviest CPU cost.
  // Computed here, so that which account uploaded the flight never reaches the page.
  const owner = locals.user != null && (await isFlightOwner(platform.env.DB, flight.id, locals.user.id));
  const gliders = owner && flight.processed_at != null ? await getGliders(platform.env.DB) : [];

  return { flight, downloadUrl, route: parseRoutePoints(route_xcontest_points), owner, gliders };
};

export const actions: Actions = {
  report: async ({ params, platform }) => {
    if (!platform?.env) return fail(503, { error: 'Database unavailable.' });
    if (!FLIGHT_ID_RE.test(params.id)) return fail(404, { error: 'Flight not found.' });
    if (!(await reportSuspicious(platform.env.DB, params.id))) return fail(404, { error: 'Flight not found.' });
    await logAction(platform.env.DB, 'FLIGHT_REPORT', { flight_id: params.id });
    return { reported: true };
  },

  delete: async ({ params, platform, locals }) => {
    if (!platform?.env) return fail(503, { ownerError: 'Database unavailable.' });
    if (!locals.user) return fail(401, { ownerError: 'Sign in first.' });
    if (!FLIGHT_ID_RE.test(params.id)) return fail(404, { ownerError: 'Flight not found.' });
    const { deleted } = await deleteUserFlights(platform.env, locals.user.id, [params.id]);
    if (deleted === 0) return fail(403, { ownerError: 'This flight is not in your account.' });
    throw redirect(303, '/account');
  },

  glider: async ({ params, request, platform, locals }) => {
    if (!platform?.env) return fail(503, { ownerError: 'Database unavailable.' });
    if (!locals.user) return fail(401, { ownerError: 'Sign in first.' });
    if (!FLIGHT_ID_RE.test(params.id)) return fail(404, { ownerError: 'Flight not found.' });
    const gliderId = Number((await request.formData()).get('glider'));
    if (!Number.isInteger(gliderId) || gliderId <= 0) return fail(400, { ownerError: 'Pick a glider.' });
    if (!(await setFlightGlider(platform.env.DB, params.id, locals.user.id, gliderId))) {
      return fail(400, { ownerError: 'The glider could not be changed.' });
    }
    return { gliderSet: true };
  },
};

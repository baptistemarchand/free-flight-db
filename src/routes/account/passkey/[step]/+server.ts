import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
  accountLabel,
  COSE_ALGORITHMS,
  newUserId,
  nowS,
  randomToken,
  relyingParty,
  startSession,
  verifyAssertion,
  verifyRegistration,
} from '$lib/auth';
import { addPasskey, createChallenge, getPasskey, getUser, listPasskeys, takeChallenge } from '$lib/db';

/**
 * The passkey ceremonies, called by src/lib/passkey.ts. Each takes two requests: the
 * options (a fresh challenge), then the browser's answer.
 *
 * - `register-options` / `register`: a new passkey. Signed out it creates an account, signed
 *   in it adds a passkey to the current one. The challenge names the account, never the client.
 * - `login-options` / `login`: sign in with any passkey of an account.
 *
 * JSON bodies only: SvelteKit refuses cross-site form posts, and a cross-site JSON post
 * needs a CORS preflight that nothing here answers.
 */
export const POST: RequestHandler = async ({ params, request, url, platform, locals, cookies }) => {
  if (!platform?.env) throw error(503, 'Database unavailable');
  const db = platform.env.DB;
  const rp = relyingParty(url);
  const fail = (message: string, status = 400) => json({ error: message }, { status });

  switch (params.step) {
    case 'register-options': {
      const user = locals.user ? await getUser(db, locals.user.id) : null;
      const userId = user?.id ?? newUserId();
      const challenge = randomToken();
      await createChallenge(db, challenge, userId, nowS());
      return json({
        challenge,
        rpId: rp.id,
        userId,
        userName: accountLabel(user?.created_at ?? nowS()),
        algorithms: COSE_ALGORITHMS,
        // So that the same device isn't registered twice.
        exclude: user ? (await listPasskeys(db, user.id)).map((p) => p.id) : [],
      });
    }

    case 'register': {
      const reg = await verifyRegistration(await readJson(request), rp);
      if (!reg) return fail('This passkey could not be verified.');
      const challenge = await takeChallenge(db, reg.challenge, nowS());
      if (!challenge?.user_id) return fail('This request expired. Try again.');
      const existing = await getUser(db, challenge.user_id);
      if (existing && existing.id !== locals.user?.id) return fail('Sign in to add a passkey to this account.', 403);
      const added = await addPasskey(
        db,
        { id: reg.credentialId, user_id: challenge.user_id, public_key: reg.publicKey, algorithm: reg.algorithm },
        !existing,
        nowS(),
      );
      if (!added) return fail('This passkey is already registered.', 409);
      if (!existing) await startSession(cookies, db, challenge.user_id);
      return json({ ok: true });
    }

    case 'login-options': {
      const challenge = randomToken();
      await createChallenge(db, challenge, null, nowS());
      return json({ challenge, rpId: rp.id });
    }

    case 'login': {
      const res = await verifyAssertion(await readJson(request), rp, (id) => getPasskey(db, id));
      if (!res) return fail('Sign-in failed. If you deleted this passkey from your account, use another one.');
      const challenge = await takeChallenge(db, res.challenge, nowS());
      if (!challenge || challenge.user_id !== null) return fail('This request expired. Try again.');
      await startSession(cookies, db, res.userId);
      return json({ ok: true });
    }
  }
  throw error(404, 'Not found');
};

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

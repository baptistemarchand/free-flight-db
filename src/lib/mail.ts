/**
 * The emails accounts need. Pages can't have an email binding, so workers/processor sends
 * them (its `Mailer` entry point, reachable only through the service binding). In `vite dev`
 * they are printed in the terminal instead.
 */
import { dev } from '$app/environment';
import { nowS, randomToken, sha256Hex } from '$lib/auth';
import { createEmailToken, getUserByEmail } from '$lib/db';

type Env = App.Platform['env'];

const LINK_TTL_S = 3600;

async function send(env: Env, to: string, subject: string, text: string): Promise<void> {
  if (dev) console.log(`\n--- Email to ${to}: ${subject}\n${text}\n---\n`);
  else await env.MAILER.send({ to, subject, text });
}

/** Create a single-use token and return the link that carries it. */
async function link(
  env: Env,
  origin: string,
  path: string,
  t: { kind: 'password' | 'email'; email: string; userId: string | null },
): Promise<string> {
  const token = randomToken();
  const now = nowS();
  await createEmailToken(env.DB, { ...t, tokenHash: await sha256Hex(token) }, now, now + LINK_TTL_S);
  return `${origin}${path}?token=${token}`;
}

/**
 * A link to choose a password, for a new account or a forgotten one. Only the mailbox
 * learns which: the page says the same thing either way.
 */
export async function sendPasswordLink(env: Env, origin: string, email: string): Promise<void> {
  const exists = (await getUserByEmail(env.DB, email)) != null;
  const url = await link(env, origin, '/account/password', { kind: 'password', email, userId: null });
  await send(
    env,
    email,
    exists ? 'Choose a new password' : 'Create your account',
    `${exists ? 'Choose a new password for your Free Flight Database account:' : 'Create your Free Flight Database account:'}

${url}

The link works once, for an hour. If you didn't ask for it, ignore this email: nothing changes.`,
  );
}

/** A link, sent to the new address, that moves the account to it. */
export async function sendEmailChangeLink(env: Env, origin: string, email: string, userId: string): Promise<void> {
  const url = await link(env, origin, '/account/email', { kind: 'email', email, userId });
  await send(
    env,
    email,
    'Confirm your new address',
    `Use this address for your Free Flight Database account:

${url}

Open it in the browser where you are signed in. The link works once, for an hour. If you didn't ask for it, ignore this email: nothing changes.`,
  );
}

/** Tells the old address, in case someone else made the change. */
export async function sendEmailChangedNotice(env: Env, oldEmail: string): Promise<void> {
  await send(
    env,
    oldEmail,
    'Your address was changed',
    `Your Free Flight Database account now uses another email address, and this one no longer signs in to it.

If you didn't do this, write to privacy@free-flight-db.org.`,
  );
}

/**
 * Passkey sign-in (WebAuthn) and sessions, Worker side. No dependency: WebCrypto does the
 * signatures, and the browser hands over the public key as SubjectPublicKeyInfo
 * (`getPublicKey()`), so the server never decodes CBOR.
 *
 * Attestation is `none`: we don't care which authenticator made a key, only that the same
 * key signs later. So registration checks the client data, the authenticator data's
 * rpIdHash and flags, and that the key imports. Sign-in checks the same plus the signature.
 * The challenges live in D1 and are single-use (`takeChallenge`), so a response can't be
 * replayed.
 */
import type { Cookies } from '@sveltejs/kit';
import type { D1Database } from '@cloudflare/workers-types';
import { b64url, fromB64url } from '$lib/b64url';
import { createSession, deleteSession, getSessionUser, type StoredPasskey } from '$lib/db';

export const SESSION_COOKIE = 'session';
/** Chrome caps a cookie's lifetime at 400 days. */
export const SESSION_TTL_S = 365 * 86400;

/** COSE algorithm ids we accept, in the order the browser should prefer them. */
export const COSE_ALGORITHMS = [-7, -8, -257] as const;
type CoseAlgorithm = (typeof COSE_ALGORITHMS)[number];

const IMPORT_PARAMS: Record<CoseAlgorithm, EcKeyImportParams | RsaHashedImportParams | Algorithm> = {
  [-7]: { name: 'ECDSA', namedCurve: 'P-256' },
  [-8]: { name: 'Ed25519' },
  [-257]: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
};
const VERIFY_PARAMS: Record<CoseAlgorithm, EcdsaParams | Algorithm> = {
  [-7]: { name: 'ECDSA', hash: 'SHA-256' },
  [-8]: { name: 'Ed25519' },
  [-257]: { name: 'RSASSA-PKCS1-v1_5' },
};

/** Authenticator data flags: user present, user verified, attested credential data. */
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

/** The site the passkeys belong to: its host name, and the origin the browser reports. */
export interface RelyingParty {
  id: string;
  origin: string;
}

export function relyingParty(url: URL): RelyingParty {
  return { id: url.hostname, origin: url.origin };
}

export function nowS(): number {
  return Math.floor(Date.now() / 1000);
}

/** Random base64url string: challenges, session tokens. */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** A new account id, also the WebAuthn user handle. 128 bits, so a collision is not a concern. */
export function newUserId(): string {
  return randomToken(16);
}

/** What the passkey manager lists the account as. We hold no name, so the creation day tells accounts apart. */
export function accountLabel(createdAt: number): string {
  return `Free Flight Database, ${new Date(createdAt * 1000).toISOString().slice(0, 10)}`;
}

async function sha256(data: Uint8Array<ArrayBuffer> | string): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function sha256Hex(s: string): Promise<string> {
  return [...(await sha256(s))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

/** A base64url field of the request body, bounded so junk can't cost much. */
function bytesField(o: Record<string, unknown>, key: string, maxChars = 4096): Uint8Array<ArrayBuffer> | null {
  const v = o[key];
  return typeof v === 'string' && v.length <= maxChars ? fromB64url(v) : null;
}

/** The client data's challenge, once its type and origin match. */
function checkClientData(bytes: Uint8Array, type: 'webauthn.create' | 'webauthn.get', rp: RelyingParty): string | null {
  let cd: unknown;
  try {
    cd = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (!isObject(cd) || cd.type !== type || cd.origin !== rp.origin || cd.crossOrigin === true) return null;
  return typeof cd.challenge === 'string' ? cd.challenge : null;
}

/** rpIdHash and flags. User verification is required: the passkey is the only factor. */
async function checkAuthenticatorData(authData: Uint8Array, rp: RelyingParty, flags: number): Promise<boolean> {
  if (authData.length < 37) return false;
  if (!equalBytes(authData.subarray(0, 32), await sha256(rp.id))) return false;
  const need = FLAG_UP | FLAG_UV | flags;
  return (authData[32] & need) === need;
}

/** The credential id inside a registration's attested credential data, after the AAGUID. */
function attestedCredentialId(authData: Uint8Array): Uint8Array | null {
  if (authData.length < 55) return null;
  const len = (authData[53] << 8) | authData[54];
  return authData.length >= 55 + len ? authData.subarray(55, 55 + len) : null;
}

function isCoseAlgorithm(v: unknown): v is CoseAlgorithm {
  return (COSE_ALGORITHMS as readonly unknown[]).includes(v);
}

async function importKey(spki: Uint8Array<ArrayBuffer>, alg: CoseAlgorithm): Promise<CryptoKey | null> {
  try {
    return await crypto.subtle.importKey('spki', spki, IMPORT_PARAMS[alg], false, ['verify']);
  } catch {
    return null;
  }
}

/** ECDSA signatures come DER-encoded; WebCrypto wants r and s side by side, 32 bytes each. */
function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (der[0] !== 0x30) return null;
  let i = der[1] & 0x80 ? 2 + (der[1] & 0x7f) : 2;
  const out = new Uint8Array(64);
  for (let n = 0; n < 2; n++) {
    if (der[i] !== 0x02) return null;
    const len = der[i + 1];
    let v = der.subarray(i + 2, i + 2 + len);
    i += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.subarray(1);
    if (v.length > 32) return null;
    out.set(v, n * 32 + 32 - v.length);
  }
  return out;
}

export interface VerifiedRegistration {
  challenge: string;
  credentialId: string;
  publicKey: Uint8Array<ArrayBuffer>;
  algorithm: CoseAlgorithm;
}

/**
 * Check a registration as `passkey.ts` sends it. Null for anything wrong. The caller still
 * has to consume the returned challenge, which says which account the passkey joins.
 */
export async function verifyRegistration(body: unknown, rp: RelyingParty): Promise<VerifiedRegistration | null> {
  if (!isObject(body)) return null;
  const id = bytesField(body, 'id');
  const clientData = bytesField(body, 'clientDataJSON');
  const authData = bytesField(body, 'authenticatorData');
  const publicKey = bytesField(body, 'publicKey');
  const algorithm = body.publicKeyAlgorithm;
  if (!id || !clientData || !authData || !publicKey || !isCoseAlgorithm(algorithm)) return null;

  const challenge = checkClientData(clientData, 'webauthn.create', rp);
  if (!challenge || !(await checkAuthenticatorData(authData, rp, FLAG_AT))) return null;
  const attested = attestedCredentialId(authData);
  if (!attested || !equalBytes(attested, id)) return null;
  if (!(await importKey(publicKey, algorithm))) return null;
  return { challenge, credentialId: b64url(id), publicKey, algorithm };
}

/**
 * Check a sign-in against the stored passkey `lookup` finds. Returns the account and the
 * challenge, which the caller still has to consume.
 */
export async function verifyAssertion(
  body: unknown,
  rp: RelyingParty,
  lookup: (id: string) => Promise<StoredPasskey | null>,
): Promise<{ userId: string; challenge: string } | null> {
  if (!isObject(body)) return null;
  const id = bytesField(body, 'id');
  const clientData = bytesField(body, 'clientDataJSON');
  const authData = bytesField(body, 'authenticatorData');
  const signature = bytesField(body, 'signature');
  if (!id || !clientData || !authData || !signature) return null;

  const challenge = checkClientData(clientData, 'webauthn.get', rp);
  if (!challenge || !(await checkAuthenticatorData(authData, rp, 0))) return null;

  const stored = await lookup(b64url(id));
  if (!stored || !isCoseAlgorithm(stored.algorithm)) return null;
  const key = await importKey(new Uint8Array(stored.public_key), stored.algorithm);
  const sig = stored.algorithm === -7 ? derToRaw(signature) : signature;
  if (!key || !sig) return null;

  const signed = new Uint8Array(authData.length + 32);
  signed.set(authData);
  signed.set(await sha256(clientData), authData.length);
  const ok = await crypto.subtle.verify(VERIFY_PARAMS[stored.algorithm], key, sig, signed);
  return ok ? { userId: stored.user_id, challenge } : null;
}

/** Sign the browser in: a random token in the cookie, its hash in D1. */
export async function startSession(cookies: Cookies, db: D1Database, userId: string): Promise<void> {
  const token = randomToken();
  const now = nowS();
  await createSession(db, await sha256Hex(token), userId, now, now + SESSION_TTL_S);
  // httpOnly, secure (but on http://localhost) and the path are SvelteKit's defaults or
  // required; SameSite=Lax keeps the cookie off cross-site POSTs.
  cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL_S });
}

/** The account the request's cookie belongs to, clearing a cookie that no longer opens a session. */
export async function sessionUser(cookies: Cookies, db: D1Database): Promise<string | null> {
  const token = cookies.get(SESSION_COOKIE);
  if (!token) return null;
  const userId = await getSessionUser(db, await sha256Hex(token), nowS());
  if (!userId) cookies.delete(SESSION_COOKIE, { path: '/' });
  return userId;
}

export async function endSession(cookies: Cookies, db: D1Database): Promise<void> {
  const token = cookies.get(SESSION_COOKIE);
  if (token) await deleteSession(db, await sha256Hex(token));
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

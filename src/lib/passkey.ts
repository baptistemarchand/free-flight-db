/**
 * Browser side of the passkey ceremonies: asks the server for a challenge, lets the
 * device create or use a passkey, and posts the answer back (src/routes/account/passkey).
 * Throws an Error whose message can be shown as is.
 */
import { b64url, fromB64url } from '$lib/b64url';

async function post<T>(step: string, body: unknown): Promise<T> {
  const res = await fetch(`/account/passkey/${step}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status}).`);
  return data as T;
}

function bytes(s: string): Uint8Array<ArrayBuffer> {
  const out = fromB64url(s);
  if (!out) throw new Error('Unexpected answer from the server.');
  return out;
}

/** The device's own errors, in words a visitor can act on. */
function explain(e: unknown): Error {
  if (e instanceof DOMException) {
    if (e.name === 'NotAllowedError') return new Error('Cancelled, or no passkey was chosen.');
    if (e.name === 'InvalidStateError') return new Error('This device already has a passkey for this account.');
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && 'PublicKeyCredential' in window;
}

/** Create a passkey: a new account when signed out, an extra passkey when signed in. */
export async function registerPasskey(): Promise<void> {
  const opts = await post<{
    challenge: string;
    rpId: string;
    userId: string;
    userName: string;
    algorithms: number[];
    exclude: string[];
  }>('register-options', {});
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: bytes(opts.challenge),
        rp: { id: opts.rpId, name: 'Free Flight Database' },
        user: { id: new TextEncoder().encode(opts.userId), name: opts.userName, displayName: opts.userName },
        pubKeyCredParams: opts.algorithms.map((alg) => ({ type: 'public-key', alg })),
        // Discoverable: signing in needs no user name, which we don't have.
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        excludeCredentials: opts.exclude.map((id) => ({ type: 'public-key', id: bytes(id) })),
      },
    })) as PublicKeyCredential;
  } catch (e) {
    throw explain(e);
  }
  const res = cred.response as AuthenticatorAttestationResponse;
  const publicKey = res.getPublicKey();
  if (!publicKey)
    throw new Error("This device's passkey type isn't supported. Try another device or password manager.");
  await post('register', {
    id: b64url(cred.rawId),
    clientDataJSON: b64url(res.clientDataJSON),
    authenticatorData: b64url(res.getAuthenticatorData()),
    publicKey: b64url(publicKey),
    publicKeyAlgorithm: res.getPublicKeyAlgorithm(),
  });
}

/** Sign in with any passkey the device holds for this site. */
export async function signInWithPasskey(): Promise<void> {
  const opts = await post<{ challenge: string; rpId: string }>('login-options', {});
  let cred: PublicKeyCredential;
  try {
    cred = (await navigator.credentials.get({
      publicKey: { challenge: bytes(opts.challenge), rpId: opts.rpId, userVerification: 'required' },
    })) as PublicKeyCredential;
  } catch (e) {
    throw explain(e);
  }
  const res = cred.response as AuthenticatorAssertionResponse;
  await post('login', {
    id: b64url(cred.rawId),
    clientDataJSON: b64url(res.clientDataJSON),
    authenticatorData: b64url(res.authenticatorData),
    signature: b64url(res.signature),
  });
}

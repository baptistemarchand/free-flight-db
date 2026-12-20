-- Optional accounts, passkeys only: a pilot signs in to list, delete and fix the flights
-- they uploaded while signed in. No name, email or password is stored: an account is the
-- public keys of its passkeys. See src/lib/auth.ts.

CREATE TABLE users (
  id          TEXT PRIMARY KEY,   -- random (newUserId), also the WebAuthn user handle
  created_at  INTEGER NOT NULL    -- epoch seconds
);

-- Several per account, so that losing one device doesn't lose the account.
CREATE TABLE passkeys (
  id          TEXT PRIMARY KEY,   -- credential id, base64url
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key  BLOB NOT NULL,      -- SubjectPublicKeyInfo, as the browser's getPublicKey() gives it
  algorithm   INTEGER NOT NULL,   -- COSE: -7 ES256, -8 EdDSA, -257 RS256
  created_at  INTEGER NOT NULL
);
CREATE INDEX idx_passkeys_user ON passkeys(user_id);

-- Signed-in browsers. The cookie holds a random token and only its hash is stored, so a
-- copy of the database opens no session.
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,   -- hex SHA-256 of the cookie value
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- WebAuthn challenges, each consumed by its first use, so that a captured response can't be
-- replayed. A registration's challenge also names the account the new passkey joins: a new
-- id for a sign-up, the signed-in account otherwise. The client never picks it.
CREATE TABLE webauthn_challenges (
  challenge   TEXT PRIMARY KEY,   -- base64url
  user_id     TEXT,               -- registration: the account; sign-in: NULL. No FK: a sign-up's account doesn't exist yet
  expires_at  INTEGER NOT NULL
);
CREATE INDEX idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);

-- Who uploaded the flight: NULL for flights uploaded signed out and for the bulk imports.
-- It links an anonymous flight to a person, so it is never in Flight / FLIGHT_COLUMNS and
-- never selected by a query whose rows leave the server (hence no `f.*` on flights).
-- Deleting the account unlinks its flights and leaves them online.
ALTER TABLE flights ADD COLUMN user_id TEXT REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX idx_flights_user ON flights(user_id, flight_date, id) WHERE user_id IS NOT NULL;

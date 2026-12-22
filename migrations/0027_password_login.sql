-- Sign-in by email and password, instead of passkeys. See src/lib/auth.ts.
--
-- Nullable because of the accounts made before, which had passkeys only and can't sign in
-- any more. `passkeys` and `webauthn_challenges` (0025) are unused from here on, and left in
-- place until those accounts' flights have been moved.
ALTER TABLE users ADD COLUMN email TEXT;          -- trimmed, lowercase (normalizeEmail)
ALTER TABLE users ADD COLUMN password_hash TEXT;  -- scrypt$N$r$p$salt$hash
CREATE UNIQUE INDEX idx_users_email ON users(email);

-- Links sent by email, each consumed by its first use. Only the token's hash is stored, so a
-- copy of the database opens no account.
--   password: choose the password of `email`'s account, creating the account if there is none.
--   email:    `user_id` changes its address to `email`.
CREATE TABLE email_tokens (
  token_hash  TEXT PRIMARY KEY,   -- hex SHA-256
  kind        TEXT NOT NULL CHECK (kind IN ('password', 'email')),
  email       TEXT NOT NULL,
  user_id     TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL,
  CHECK ((kind = 'email') = (user_id IS NOT NULL))
);
CREATE INDEX idx_email_tokens_expires ON email_tokens(expires_at);
CREATE INDEX idx_email_tokens_email ON email_tokens(email);
CREATE INDEX idx_email_tokens_user ON email_tokens(user_id);

-- Attempt counters for sign-ins and emails sent. The key is a hash that covers an email or
-- IP address. A row whose window (an hour at most) has ended goes at the next attempt by
-- anyone.
CREATE TABLE rate_limits (
  key         TEXT PRIMARY KEY,
  count       INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_expires ON rate_limits(expires_at);

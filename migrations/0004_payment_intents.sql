ALTER TABLE bookings ADD COLUMN idempotency_key TEXT;
ALTER TABLE bookings ADD COLUMN guest_name_ciphertext TEXT;
ALTER TABLE bookings ADD COLUMN guest_email_ciphertext TEXT;
ALTER TABLE bookings ADD COLUMN notes_ciphertext TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS bookings_idempotency_key_idx ON bookings(idempotency_key);
UPDATE bookings
SET guest_name = 'Encrypted',
    guest_email = 'encrypted@example.invalid',
    guest_phone = '***',
    notes = ''
WHERE idempotency_key IS NULL;

CREATE TABLE IF NOT EXISTS payment_intents (
  id TEXT PRIMARY KEY,
  booking_reference TEXT NOT NULL UNIQUE REFERENCES bookings(reference),
  idempotency_key TEXT NOT NULL UNIQUE,
  current_idempotency_key TEXT,
  access_token_hash TEXT NOT NULL,
  phone_ciphertext TEXT NOT NULL,
  phone_masked TEXT NOT NULL,
  consent_at TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('initiating', 'pending', 'paid', 'failed', 'timed_out', 'review', 'unknown')),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_attempt_at TEXT,
  last_status_check_at TEXT,
  provider_request_id TEXT UNIQUE,
  provider_transaction_id TEXT,
  failure_reason TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_intents_status_idx ON payment_intents(status, updated_at);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id TEXT PRIMARY KEY,
  payment_intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  idempotency_key TEXT NOT NULL UNIQUE,
  attempt_number INTEGER NOT NULL,
  phone_masked TEXT NOT NULL,
  phone_ciphertext TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('initiating', 'pending', 'paid', 'failed', 'timed_out', 'review', 'unknown')),
  provider_request_id TEXT UNIQUE,
  provider_transaction_id TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_attempts_intent_idx ON payment_attempts(payment_intent_id, attempt_number);

CREATE TABLE IF NOT EXISTS payment_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_intent_id TEXT NOT NULL REFERENCES payment_intents(id),
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  detail_code TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payment_audit_intent_idx ON payment_audit(payment_intent_id, created_at);

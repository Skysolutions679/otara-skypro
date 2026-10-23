CREATE TABLE accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('host', 'host_staff')),
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'expiring_soon', 'expired', 'disabled')),
  access_starts_at TEXT NOT NULL,
  access_expires_at TEXT NOT NULL,
  created_by INTEGER REFERENCES accounts(id),
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);
CREATE INDEX accounts_expiry_idx ON accounts(access_expires_at);

CREATE TABLE account_event_assignments (
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  event_id INTEGER NOT NULL REFERENCES events(id),
  PRIMARY KEY (account_id, event_id)
);
CREATE INDEX account_event_assignments_event_idx ON account_event_assignments(event_id);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_email TEXT NOT NULL,
  account_id INTEGER REFERENCES accounts(id),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX audit_log_account_idx ON audit_log(account_id, created_at);

CREATE TABLE expiration_job_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  status TEXT NOT NULL,
  processed_count INTEGER NOT NULL DEFAULT 0,
  error TEXT
);

CREATE TABLE account_invites (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE account_notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id),
  creator_email TEXT NOT NULL,
  notification_type TEXT NOT NULL CHECK (notification_type IN ('invite', 'expiry_72h', 'expiry_24h', 'expired')),
  due_at TEXT NOT NULL,
  sent_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  UNIQUE (account_id, notification_type)
);
CREATE INDEX account_notifications_due_idx ON account_notifications(due_at, sent_at);

CREATE TABLE IF NOT EXISTS signup_notices (
  id TEXT PRIMARY KEY NOT NULL,
  queued_at INTEGER NOT NULL,
  attempted_at INTEGER,
  sent_at INTEGER,
  delivery_id TEXT
);

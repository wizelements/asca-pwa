-- Each published field change can be reviewed and safely restored.
CREATE TABLE IF NOT EXISTS site_content_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  field_key TEXT NOT NULL,
  before_value TEXT NOT NULL,
  after_value TEXT NOT NULL,
  actor_id INTEGER,
  actor_name TEXT NOT NULL,
  restored_from INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS site_content_history_field_idx
  ON site_content_history(field_key, id DESC);

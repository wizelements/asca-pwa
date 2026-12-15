-- ASCA client-editable static page content.
-- Additive and idempotent: safe to execute before every production build.

CREATE TABLE IF NOT EXISTS site_content (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_by INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX IF NOT EXISTS site_content_updated_at_idx
  ON site_content(updated_at);

-- ASCA's confirmed membership total while the initial roster is imported.
-- Keep the row after the handoff so later deployments cannot reapply the total.
INSERT INTO site_content (key, value) VALUES ('members.initial_count', '43')
  ON CONFLICT(key) DO NOTHING;

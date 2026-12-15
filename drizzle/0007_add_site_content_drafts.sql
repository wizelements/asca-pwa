CREATE TABLE IF NOT EXISTS site_content_drafts (
  editor_id INTEGER NOT NULL,
  page_id TEXT NOT NULL,
  version TEXT NOT NULL,
  changes TEXT NOT NULL,
  PRIMARY KEY (editor_id, page_id)
);

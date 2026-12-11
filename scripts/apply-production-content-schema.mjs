import { createClient } from '@libsql/client/http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const isProductionMain =
  process.env.VERCEL_ENV === 'production' &&
  process.env.VERCEL_GIT_COMMIT_REF === 'main';

if (!isProductionMain) {
  console.log('[schema] Production content migration skipped outside Vercel production/main.');
  process.exit(0);
}

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!url || !authToken) {
  throw new Error('[schema] Production Turso credentials are unavailable; refusing to build against an unmigrated schema.');
}

const here = dirname(fileURLToPath(import.meta.url));
const db = createClient({ url, authToken });

try {
  const migrations = ['0005_add_site_content.sql', '0006_add_site_content_history.sql', '0007_add_site_content_drafts.sql'];
  for (const file of migrations) {
    await db.executeMultiple(await readFile(join(here, '..', 'drizzle', file), 'utf8'));
  }
  const check = await db.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('site_content', 'site_content_history', 'site_content_drafts')"
  );
  if (check.rows.length !== migrations.length) {
    throw new Error('[schema] Page text, history and draft tables were not verified after migration.');
  }
  console.log('[schema] Client-editable content schema verified.');
} finally {
  await db.close();
}

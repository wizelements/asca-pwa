import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createClient } from '@libsql/client';

import { getDb } from '../lib/db.ts';
import { getPublicMemberCount, importMemberNames } from '../lib/member-roster.ts';

test('imports a private roster once and switches the public total to the complete roster', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'asca-roster-'));
  const db = createClient({ url: `file:${join(folder, 'test.db')}` });
  getDb.__testClient = db;
  try {
    await db.executeMultiple(`CREATE TABLE members (
      first_name TEXT, last_name TEXT, email TEXT, is_active INTEGER, join_date INTEGER
    );
    CREATE TABLE activities (type TEXT, title TEXT, user TEXT, timestamp INTEGER);`);
    const seed = await readFile(new URL('../drizzle/0005_add_site_content.sql', import.meta.url), 'utf8');
    await db.executeMultiple(seed);

    assert.equal(await getPublicMemberCount(), 43);
    await assert.rejects(() => importMemberNames('Good Name\nBad,Input', 'Test'), /Check name 2/);
    assert.deepEqual(await importMemberNames('\uFEFFFull Name\r\n"Zoë Example"\r\nZOË EXAMPLE\r\n', 'Test'), { added: 1, skipped: 1 });
    assert.deepEqual(await importMemberNames('Zoë Example', 'Test'), { added: 0, skipped: 1 });
    assert.equal(await getPublicMemberCount(), 43);
    const first = (await db.execute('SELECT * FROM members')).rows[0];
    assert.equal(first.email, '');
    assert.equal(first.join_date, null);

    const rest = Array.from({ length: 42 }, (_, index) => `Test Member ${index + 2}`).join('\n');
    assert.deepEqual(await importMemberNames(rest, 'Test'), { added: 42, skipped: 0 });
    await db.execute("UPDATE members SET is_active = 0 WHERE first_name = 'Zoë'");
    await db.executeMultiple(seed);
    assert.equal(await getPublicMemberCount(), 42);
  } finally {
    delete getDb.__testClient;
    db.close();
    await rm(folder, { recursive: true });
  }
});

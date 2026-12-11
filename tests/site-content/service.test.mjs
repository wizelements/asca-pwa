import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { readFileSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { getDb } from '../../lib/db.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '../..');
const dbPath = '/tmp/asca-site-content-test.db';
let db;

describe('client-editable site content', () => {
  before(async () => {
    try { unlinkSync(dbPath); } catch {}
    db = createClient({ url: `file:${dbPath}` });
    const migration = readFileSync(join(root, 'drizzle/0005_add_site_content.sql'), 'utf8');
    await db.executeMultiple(migration);
    process.env.TURSO_DATABASE_URL = `file:${dbPath}`;
    process.env.TURSO_AUTH_TOKEN = '';
    getDb.__testClient = db;
  });

  after(async () => {
    if (db) await db.close();
    delete getDb.__testClient;
    try { unlinkSync(dbPath); } catch {}
  });

  it('falls back to safe code defaults when no overrides exist', async () => {
    const { getSiteContent } = await import('../../lib/site-content.ts');
    const values = await getSiteContent();
    assert.equal(values['about.hero.title'], 'About ASCA');
    assert.deepEqual(values['members.reasons.items'], [
      'A shared love of horses',
      'Friendship and fellowship',
      'Trail rides and events',
      'Learning opportunities',
      'Community service',
      'Leadership opportunities',
    ]);
  });

  it('round-trips text and list overrides in one atomic batch', async () => {
    const { getSiteContent, updateSiteContent } = await import('../../lib/site-content.ts');
    await updateSiteContent({
      'about.hero.title': 'About Our Club',
      'members.reasons.items': ['Ride together', 'Serve together'],
    }, 1);

    const values = await getSiteContent();
    assert.equal(values['about.hero.title'], 'About Our Club');
    assert.deepEqual(values['members.reasons.items'], ['Ride together', 'Serve together']);
  });

  it('rejects unknown, blank, oversized, and malformed list values', async () => {
    const { updateSiteContent } = await import('../../lib/site-content.ts');
    await assert.rejects(
      () => updateSiteContent({ 'not.a.real.key': 'Nope' }, 1),
      /Unknown page text field/
    );
    await assert.rejects(
      () => updateSiteContent({ 'about.hero.title': '   ' }, 1),
      /cannot be blank/
    );
    await assert.rejects(
      () => updateSiteContent({ 'about.hero.title': 'X'.repeat(101) }, 1),
      /100 characters or fewer/
    );
    await assert.rejects(
      () => updateSiteContent({ 'members.reasons.items': 'not-a-list' }, 1),
      /must be a list/
    );
    await assert.rejects(
      () => updateSiteContent({ 'about.officers.items': ['President only, missing delimiter'] }, 1),
      /Each officer must use/
    );
  });

  it('does not persist valid fields when the same request contains an invalid field', async () => {
    const { getSiteContent, updateSiteContent } = await import('../../lib/site-content.ts');
    const beforeValues = await getSiteContent();

    await assert.rejects(
      () => updateSiteContent({
        'about.hero.title': 'This Must Roll Back',
        'unknown.key': 'Invalid',
      }, 1),
      /Unknown page text field/
    );

    const afterValues = await getSiteContent();
    assert.equal(afterValues['about.hero.title'], beforeValues['about.hero.title']);
  });

  it('rejects the full batch on a stale value and accepts still-current independent fields', async () => {
    const { getSiteContent, updateSiteContent, SiteContentConflictError } = await import('../../lib/site-content.ts');
    const titleKey = 'about.hero.title';
    const listKey = 'members.reasons.items';
    const original = await getSiteContent();
    await updateSiteContent({ [titleKey]: 'First editor won' }, 1, { [titleKey]: original[titleKey] });

    await assert.rejects(() => updateSiteContent({
      [titleKey]: 'Stale editor edit',
      [listKey]: ['An unrelated edit in the same save'],
    }, 2, {
      [titleKey]: original[titleKey],
      [listKey]: original[listKey],
    }), SiteContentConflictError);

    const afterConflict = await getSiteContent();
    assert.equal(afterConflict[titleKey], 'First editor won');
    assert.deepEqual(afterConflict[listKey], original[listKey]);

    await updateSiteContent({ [listKey]: ['An independent edit'] }, 2, { [listKey]: original[listKey] });
    const afterIndependentSave = await getSiteContent();
    assert.equal(afterIndependentSave[titleKey], 'First editor won');
    assert.deepEqual(afterIndependentSave[listKey], ['An independent edit']);
  });

  it('commits content and its activity together, and rolls both back on audit failure', async () => {
    const { getSiteContent, updateSiteContent } = await import('../../lib/site-content.ts');
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];

    // The test database has no activities table. The attempted save must roll back.
    await assert.rejects(() => updateSiteContent(
      { [key]: 'Must not be published' }, 1, { [key]: original }, 'Test officer'
    ), /no such table.*activities/i);
    assert.equal((await getSiteContent())[key], original);

    await db.execute(`CREATE TABLE activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL, title TEXT NOT NULL, user TEXT NOT NULL, timestamp INTEGER
    )`);
    await updateSiteContent({ [key]: 'Audited change' }, 1, { [key]: original }, 'Test officer');
    assert.equal((await getSiteContent())[key], 'Audited change');
    const activity = await db.execute('SELECT type, title, user FROM activities');
    assert.deepEqual(
      activity.rows.map(({ type, title, user }) => ({ type, title, user })),
      [{ type: 'site-content', title: 'Updated public page text', user: 'Test officer' }]
    );
  });

  it('reports an audit failure without saving and confirms a committed save if cache refresh fails', async () => {
    const { signToken, getPasswordVersion } = await import('../../lib/auth.ts');
    const { getSiteContent } = await import('../../lib/site-content.ts');
    const { POST } = await import('../../app/api/site-content/route.ts');
    process.env.NEXTAUTH_SECRET = 'disposable-test-secret-at-least-32-characters';
    const password = 'test-password-hash';
    await db.execute(`CREATE TABLE users (
      id INTEGER PRIMARY KEY, email TEXT, password TEXT, name TEXT, role TEXT, is_active INTEGER
    )`);
    await db.execute({
      sql: 'INSERT INTO users (id, email, password, name, role, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      args: [1, 'officer@example.com', password, 'Test officer', 'admin', 1],
    });
    const token = await signToken({
      sub: '1', email: 'officer@example.com', name: 'Test officer',
      role: 'admin', passwordVersion: getPasswordVersion(password),
    });
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];
    const request = () => new Request('http://localhost/api/site-content', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates: { [key]: 'Route tested change' }, expectedValues: { [key]: original } }),
    });

    await db.execute(`CREATE TRIGGER reject_site_content_audit BEFORE INSERT ON activities
      BEGIN SELECT RAISE(ABORT, 'synthetic audit failure'); END`);
    const rejected = await POST(request());
    assert.equal(rejected.status, 500);
    assert.equal((await rejected.json()).error, 'Unable to save page text. Please try again.');
    assert.equal((await getSiteContent())[key], original);
    await db.execute('DROP TRIGGER reject_site_content_audit');

    // Direct invocation has no Next cache context, exercising the post-commit failure path.
    const saved = await POST(request());
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).refreshPending, true);
    assert.equal((await getSiteContent())[key], 'Route tested change');
    const audit = await db.execute("SELECT COUNT(*) AS count FROM activities WHERE user = 'Test officer'");
    assert.equal(Number(audit.rows[0].count), 2);
  });
});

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
    await db.executeMultiple(readFileSync(join(root, 'drizzle/0006_add_site_content_history.sql'), 'utf8'));
    await db.executeMultiple(readFileSync(join(root, 'drizzle/0007_add_site_content_drafts.sql'), 'utf8'));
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
      () => updateSiteContent({ 'about.hero.title': '<script>test</script>' }, 1),
      /must be plain text/
    );
    await assert.rejects(
      () => updateSiteContent({ 'about.officers.items': ['President only, missing delimiter'] }, 1),
      /Each officer must use/
    );
  });

  it('accepts only public ASCA site paths for editable buttons', async () => {
    const { validateSiteContentUpdates } = await import('../../lib/site-content.ts');
    const key = 'members.final.eventsLink';
    for (const path of ['/about', '/#contact', '/gallery/example-album', '/gallery?category=Show%20Photos']) {
      assert.equal(validateSiteContentUpdates({ [key]: path })[0].value, path);
    }
    for (const path of [
      '/admin', '/gallery/../../admin', '/%2Foutside.example', '/%5coutside.example',
      '//outside.example', '/\\outside.example', 'https://outside.example', 'javascript:alert(1)',
    ]) {
      assert.throws(() => validateSiteContentUpdates({ [key]: path }), /must be a public ASCA website path/);
    }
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

  it('records field history, restores the prior value and rejects stale or unauthorized restores', async () => {
    const { signToken, getPasswordVersion } = await import('../../lib/auth.ts');
    const { getSiteContent } = await import('../../lib/site-content.ts');
    const { GET, POST } = await import('../../app/api/site-content/route.ts');
    const password = 'test-password-hash';
    const makeToken = (sub, role, email) => signToken({
      sub, role, email, name: 'Test officer', passwordVersion: getPasswordVersion(password),
    });
    const admin = await makeToken('1', 'admin', 'officer@example.com');
    await db.execute({
      sql: 'INSERT INTO users (id, email, password, name, role, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      args: [2, 'viewer@example.com', password, 'Viewer', 'viewer', 1],
    });
    const viewer = await makeToken('2', 'viewer', 'viewer@example.com');
    const request = (method, token, body, query = '') => new Request(`http://localhost/api/site-content${query}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

    assert.equal((await GET(request('GET', null, null, '?historyPage=about'))).status, 401);
    const list = await GET(request('GET', viewer, null, '?historyPage=about'));
    assert.equal(list.status, 200);
    const entries = (await list.json()).history;
    const saved = entries.find((entry) => entry.afterValue === 'Route tested change');
    assert.ok(saved);
    assert.equal(saved.beforeValue, 'Audited change');
    assert.equal(saved.actorName, 'Test officer');
    assert.equal((await POST(request('POST', viewer, { restoreRevisionId: saved.id }))).status, 403);

    const restored = await POST(request('POST', admin, { restoreRevisionId: saved.id }));
    assert.equal(restored.status, 200);
    assert.equal((await getSiteContent())['about.hero.title'], 'Audited change');
    const history = await GET(request('GET', admin, null, '?historyPage=about'));
    const latest = (await history.json()).history[0];
    assert.equal(latest.restoredFrom, saved.id);
    assert.equal(latest.beforeValue, 'Route tested change');
    assert.equal(latest.afterValue, 'Audited change');
    assert.equal((await POST(request('POST', admin, { restoreRevisionId: saved.id }))).status, 409);
    assert.equal((await getSiteContent())['about.hero.title'], 'Audited change');
  });

  it('rolls back the edit and audit if revision history cannot be written', async () => {
    const { getSiteContent, updateSiteContent } = await import('../../lib/site-content.ts');
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];
    const auditBefore = Number((await db.execute('SELECT COUNT(*) AS count FROM activities')).rows[0].count);
    await db.execute(`CREATE TRIGGER reject_history BEFORE INSERT ON site_content_history
      BEGIN SELECT RAISE(ABORT, 'synthetic history failure'); END`);
    try {
      await assert.rejects(() => updateSiteContent(
        { [key]: 'Must roll back' }, 1, { [key]: original }, 'Test officer'
      ), /synthetic history failure/);
      assert.equal((await getSiteContent())[key], original);
      assert.equal(Number((await db.execute('SELECT COUNT(*) AS count FROM activities')).rows[0].count), auditBefore);
    } finally {
      await db.execute('DROP TRIGGER reject_history');
    }
  });

  it('preserves existing data when history migration is repeated and pages through older entries', async () => {
    const { getSiteContent, listSiteContentHistory } = await import('../../lib/site-content.ts');
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];
    const migration = readFileSync(join(root, 'drizzle/0006_add_site_content_history.sql'), 'utf8');
    await db.executeMultiple(migration);
    await db.executeMultiple(migration);
    assert.equal((await getSiteContent())[key], original);
    for (let index = 0; index < 55; index++) {
      await db.execute({
        sql: 'INSERT INTO site_content_history (field_key, before_value, after_value, actor_name) VALUES (?, ?, ?, ?)',
        args: [key, `old ${index}`, `new ${index}`, 'Test officer'],
      });
    }
    const first = await listSiteContentHistory([key]);
    const second = await listSiteContentHistory([key], first[first.length - 1].id);
    assert.equal(first.length, 50);
    assert.ok(second.length >= 5);
    assert.ok(second.every((entry) => entry.id < first[first.length - 1].id));
    assert.equal(new Set([...first, ...second].map((entry) => entry.id)).size, first.length + second.length);
  });

  it('keeps existing content intact until the history migration has been applied', async () => {
    const { getSiteContent, isSiteContentWritable, updateSiteContent } = await import('../../lib/site-content.ts');
    const legacyPath = '/tmp/asca-site-content-legacy-test.db';
    try { unlinkSync(legacyPath); } catch {}
    const legacy = createClient({ url: `file:${legacyPath}` });
    try {
      await legacy.executeMultiple(readFileSync(join(root, 'drizzle/0005_add_site_content.sql'), 'utf8'));
      await legacy.execute('CREATE TABLE activities (type TEXT, title TEXT, user TEXT, timestamp INTEGER)');
      getDb.__testClient = legacy;
      const key = 'about.hero.title';
      const original = (await getSiteContent())[key];
      assert.equal(await isSiteContentWritable(), false);
      await assert.rejects(
        () => updateSiteContent({ [key]: 'Premature edit' }, 1, { [key]: original }, 'Test officer'),
        /has not been migrated/
      );
      assert.equal((await getSiteContent())[key], original);
      await legacy.executeMultiple(readFileSync(join(root, 'drizzle/0006_add_site_content_history.sql'), 'utf8'));
      assert.equal(await isSiteContentWritable(), false);
      await legacy.executeMultiple(readFileSync(join(root, 'drizzle/0007_add_site_content_drafts.sql'), 'utf8'));
      assert.equal(await isSiteContentWritable(), true);
      await updateSiteContent({ [key]: 'Safe edit' }, 1, { [key]: original }, 'Test officer');
      assert.equal((await getSiteContent())[key], 'Safe edit');
    } finally {
      getDb.__testClient = db;
      await legacy.close();
      try { unlinkSync(legacyPath); } catch {}
    }
  });

  it('keeps drafts private and publishes only the current version with its unchanged baseline', async () => {
    const { getSiteContent, SiteContentConflictError } = await import('../../lib/site-content.ts');
    const { saveSiteContentDraft, publishSiteContentDraft, readSiteContentPreview, listSiteContentDrafts } =
      await import('../../lib/site-content-drafts.ts');
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];
    const changes = { [key]: 'Private proposal' };
    const baseline = { [key]: original };
    const draft = await saveSiteContentDraft(1, 'about', null, changes, baseline);
    assert.equal((await getSiteContent())[key], original);
    assert.equal((await readSiteContentPreview(1, 'about', draft.version))[key], changes[key]);
    assert.equal(await readSiteContentPreview(2, 'about', draft.version), null);
    await assert.rejects(() => saveSiteContentDraft(1, 'members', null, changes, baseline), /Unknown page text field/);
    await assert.rejects(
      () => saveSiteContentDraft(1, 'about', null, changes, baseline), SiteContentConflictError
    );

    const otherDraft = await saveSiteContentDraft(2, 'about', null, { [key]: 'Other editor' }, baseline);
    await publishSiteContentDraft(1, 'Test officer', 'about', draft.version);
    assert.equal((await getSiteContent())[key], changes[key]);
    assert.equal(await readSiteContentPreview(1, 'about', draft.version), null);
    assert.deepEqual(await listSiteContentDrafts(1), []);
    await assert.rejects(() => publishSiteContentDraft(1, 'Test officer', 'about', draft.version), SiteContentConflictError);
    await assert.rejects(() => publishSiteContentDraft(2, 'Other editor', 'about', otherDraft.version), SiteContentConflictError);
    assert.equal((await listSiteContentDrafts(2))[0].version, otherDraft.version);
  });

  it('keeps the draft and existing public text when publishing cannot record history', async () => {
    const { getSiteContent } = await import('../../lib/site-content.ts');
    const { saveSiteContentDraft, publishSiteContentDraft, listSiteContentDrafts, discardSiteContentDraft } =
      await import('../../lib/site-content-drafts.ts');
    const key = 'about.hero.title';
    const original = (await getSiteContent())[key];
    const draft = await saveSiteContentDraft(1, 'about', null, { [key]: 'Failed publication' }, { [key]: original });
    await db.execute(`CREATE TRIGGER reject_draft_history BEFORE INSERT ON site_content_history
      BEGIN SELECT RAISE(ABORT, 'synthetic history failure'); END`);
    try {
      await assert.rejects(() => publishSiteContentDraft(1, 'Test officer', 'about', draft.version), /synthetic history failure/);
      assert.equal((await getSiteContent())[key], original);
      assert.equal((await listSiteContentDrafts(1))[0].version, draft.version);
    } finally {
      await db.execute('DROP TRIGGER reject_draft_history');
      await discardSiteContentDraft(1, 'about', draft.version);
    }
  });
});

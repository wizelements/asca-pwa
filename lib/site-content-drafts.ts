import 'server-only';

import { randomUUID } from 'node:crypto';
import type { Client } from '@libsql/client/http';

import { getDb, withTransaction } from '@/lib/db';
import { SITE_CONTENT_PAGES } from '@/lib/content/site-content';
import {
  SiteContentConflictError, commitSiteContent, readSiteContent, validateSiteContentUpdates,
  type SiteContentValues,
} from '@/lib/site-content';

export type SiteContentDraft = {
  pageId: string;
  version: string;
  updates: SiteContentValues;
  expectedValues: SiteContentValues;
};

function readDraft(row: Record<string, unknown>): SiteContentDraft {
  return { ...JSON.parse(String(row.changes)), pageId: String(row.page_id), version: String(row.version) };
}

export async function listSiteContentDrafts(editorId: number) {
  const result = await getDb().execute({
    sql: 'SELECT page_id, version, changes FROM site_content_drafts WHERE editor_id = ?',
    args: [editorId],
  });
  return result.rows.map(readDraft);
}

async function getDraft(db: Pick<Client, 'execute'>, editorId: number, pageId: string) {
  const result = await db.execute({
    sql: 'SELECT page_id, version, changes FROM site_content_drafts WHERE editor_id = ? AND page_id = ?',
    args: [editorId, pageId],
  });
  return result.rows[0] ? readDraft(result.rows[0]) : null;
}

export async function readSiteContentPreview(editorId: number, pageId: string, version: string) {
  const db = getDb();
  const draft = await getDraft(db, editorId, pageId);
  if (draft?.version !== version) return null;
  return { ...await readSiteContent(db), ...draft.updates };
}

function checkVersion(draft: SiteContentDraft | null, version: string | null) {
  if ((draft?.version ?? null) !== version) {
    throw new SiteContentConflictError('This draft changed in another session. Reload to see the latest saved version.');
  }
}

function validatePageUpdates(pageId: string, updates: Record<string, unknown>) {
  const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
  const keys = new Set(page?.sections.flatMap((section) => section.fields.map((field) => field.key)));
  if (!page || Object.keys(updates).some((key) => !keys.has(key))) {
    throw new Error('Unknown page text field for this draft.');
  }
  return validateSiteContentUpdates(updates);
}

export async function saveSiteContentDraft(
  editorId: number,
  pageId: string,
  version: string | null,
  updates: Record<string, unknown>,
  expectedValues: Record<string, unknown>
) {
  const validated = validatePageUpdates(pageId, updates);
  return withTransaction(async (tx) => {
    const current = await getDraft(tx, editorId, pageId);
    checkVersion(current, version);
    const published = await readSiteContent(tx);
    const baselines: SiteContentValues = {};
    for (const { key } of validated) {
      const existing = current?.expectedValues[key];
      if (existing === undefined && JSON.stringify(expectedValues[key]) !== JSON.stringify(published[key])) {
        throw new SiteContentConflictError();
      }
      baselines[key] = existing ?? published[key];
    }
    const draft: SiteContentDraft = {
      pageId,
      version: randomUUID(),
      updates: Object.fromEntries(validated.map(({ key, value }) => [key, value])),
      expectedValues: baselines,
    };
    await tx.execute({
      sql: `INSERT INTO site_content_drafts (editor_id, page_id, version, changes) VALUES (?, ?, ?, ?)
            ON CONFLICT(editor_id, page_id) DO UPDATE SET version = excluded.version, changes = excluded.changes`,
      args: [editorId, pageId, draft.version, JSON.stringify({ updates: draft.updates, expectedValues: baselines })],
    });
    return draft;
  });
}

async function removeDraft(db: Pick<Client, 'execute'>, editorId: number, pageId: string) {
  await db.execute({
    sql: 'DELETE FROM site_content_drafts WHERE editor_id = ? AND page_id = ?',
    args: [editorId, pageId],
  });
}

export async function discardSiteContentDraft(editorId: number, pageId: string, version: string) {
  await withTransaction(async (tx) => {
    checkVersion(await getDraft(tx, editorId, pageId), version);
    await removeDraft(tx, editorId, pageId);
  });
}

export async function publishSiteContentDraft(editorId: number, actorName: string, pageId: string, version: string) {
  return withTransaction(async (tx) => {
    const draft = await getDraft(tx, editorId, pageId);
    if (!draft) throw new SiteContentConflictError('This draft is gone. Reload to see the latest published page text.');
    checkVersion(draft, version);
    const values = await commitSiteContent(tx, validatePageUpdates(pageId, draft.updates), {
      updatedBy: editorId, expectedValues: draft.expectedValues, activityUser: actorName,
    });
    await removeDraft(tx, editorId, pageId);
    return { values, updatedKeys: Object.keys(draft.updates) };
  });
}

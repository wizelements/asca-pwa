import { revalidatePath, revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import { requireAuth } from '@/lib/auth';
import { CACHE_TAG_EVENTS } from '@/lib/db/queries-cache';
import { SITE_CONTENT_PAGES } from '@/lib/content/site-content';
import {
  SiteContentConflictError,
  getSiteContent,
  getSiteContentHistoryEntry,
  isSiteContentWritable,
  listSiteContentHistory,
  updateSiteContent,
  type SiteContentValues,
} from '@/lib/site-content';
import {
  discardSiteContentDraft, listSiteContentDrafts, publishSiteContentDraft, saveSiteContentDraft,
} from '@/lib/site-content-drafts';

function canWrite(role: string) {
  return role === 'admin' || role === 'editor';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function publishedResponse(values: SiteContentValues, updatedKeys: string[]) {
  let refreshPending = false;
  try {
    if (updatedKeys.some((key) => key.startsWith('shared.meeting.'))) revalidateTag(CACHE_TAG_EVENTS);
    const sharedChange = updatedKeys.some((key) => key.startsWith('shared.'));
    if (sharedChange) {
      revalidatePath('/', 'layout');
    }
    for (const page of SITE_CONTENT_PAGES) {
      const hasUpdatedField = page.sections.some((section) =>
        section.fields.some(({ key }) => updatedKeys.includes(key))
      );
      if (sharedChange || hasUpdatedField) revalidatePath(page.publicPath);
    }
  } catch (error) {
    refreshPending = true;
    console.error('[SITE CONTENT CACHE REFRESH]', error);
  }
  return NextResponse.json({ values, refreshPending, updatedKeys });
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const params = new URL(request.url).searchParams;
    if (params.get('drafts') === '1') {
      if (!canWrite(user.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      return NextResponse.json({ drafts: await listSiteContentDrafts(Number(user.sub)) }, {
        headers: { 'Cache-Control': 'private, no-store' },
      });
    }
    const historyPage = params.get('historyPage');
    if (historyPage !== null) {
      const page = SITE_CONTENT_PAGES.find((item) => item.id === historyPage);
      if (!page) return NextResponse.json({ error: 'Unknown page.' }, { status: 400 });
      const beforeParam = params.get('beforeId');
      const beforeId = beforeParam === null ? undefined : Number(beforeParam);
      if (beforeId !== undefined && (!Number.isSafeInteger(beforeId) || beforeId < 1)) {
        return NextResponse.json({ error: 'Invalid history position.' }, { status: 400 });
      }
      const keys = page.sections.flatMap((section) => section.fields.map((field) => field.key));
      const history = await listSiteContentHistory(keys, beforeId);
      return NextResponse.json({ history, canWrite: canWrite(user.role) });
    }
    const [values, writable] = await Promise.all([getSiteContent(), isSiteContentWritable()]);
    return NextResponse.json({ values, writable, canWrite: canWrite(user.role) });
  } catch (error: any) {
    if (error?.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (/no such table:\s*site_content_drafts/i.test(error?.message)) {
      return NextResponse.json({ error: 'Draft storage needs to be set up before editing.' }, { status: 503 });
    }
    console.error('[SITE CONTENT GET]', error);
    return NextResponse.json({ error: 'Unable to load page text.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!canWrite(user.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const body: unknown = await request.json().catch(() => null);
    if (!isRecord(body)) {
      return NextResponse.json({ error: 'Page text updates are required.' }, { status: 400 });
    }
    if (body.action !== undefined) {
      const { action, pageId, version } = body;
      if (typeof pageId !== 'string' || !SITE_CONTENT_PAGES.some((page) => page.id === pageId) ||
          !(version === null || (typeof version === 'string' && version.length === 36))) {
        return NextResponse.json({ error: 'Choose a valid page and draft version.' }, { status: 400 });
      }
      const editorId = Number(user.sub);
      if (action === 'saveDraft' && isRecord(body.updates) && isRecord(body.expectedValues)) {
        const draft = await saveSiteContentDraft(editorId, pageId, version, body.updates, body.expectedValues);
        return NextResponse.json({ draft });
      }
      if (action === 'discardDraft' && version) {
        await discardSiteContentDraft(editorId, pageId, version);
        return NextResponse.json({ values: await getSiteContent() });
      }
      if (action === 'publishDraft' && version) {
        const { values, updatedKeys } = await publishSiteContentDraft(editorId, user.name || user.email, pageId, version);
        return publishedResponse(values, updatedKeys);
      }
      return NextResponse.json({ error: 'Choose an action for this draft.' }, { status: 400 });
    }
    let updates: Record<string, unknown>;
    let expectedValues: Record<string, unknown>;
    let restoredFrom: number | undefined;
    if (body.restoreRevisionId !== undefined) {
      if (!Number.isSafeInteger(body.restoreRevisionId) || Number(body.restoreRevisionId) < 1) {
        return NextResponse.json({ error: 'Choose a valid history entry.' }, { status: 400 });
      }
      const revision = await getSiteContentHistoryEntry(Number(body.restoreRevisionId));
      if (!revision) return NextResponse.json({ error: 'History entry not found.' }, { status: 404 });
      updates = { [revision.fieldKey]: revision.beforeValue };
      expectedValues = { [revision.fieldKey]: revision.afterValue };
      restoredFrom = revision.id;
    } else if (isRecord(body.updates) && isRecord(body.expectedValues)) {
      updates = body.updates;
      expectedValues = body.expectedValues;
    } else {
      return NextResponse.json({ error: 'Page text updates are required.' }, { status: 400 });
    }
    if (!isRecord(expectedValues) || !Object.keys(updates).every((key) => Object.prototype.hasOwnProperty.call(expectedValues, key))) {
      return NextResponse.json({ error: 'Reload the editor before saving page text.' }, { status: 400 });
    }

    const values = await updateSiteContent(updates, Number(user.sub), expectedValues, user.name || user.email, restoredFrom);
    return publishedResponse(values, Object.keys(updates));
  } catch (error: any) {
    if (error instanceof SiteContentConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error?.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const message = error instanceof Error ? error.message : 'Unable to save page text.';
    const validation =
      /cannot be blank|must be|needs at least|too many|unknown page text|no page text/i.test(message);
    const notMigrated = /has not been migrated|no such table:\s*site_content(?:_drafts|_history)?\b/i.test(message);
    if (!validation && !notMigrated) console.error('[SITE CONTENT POST]', error);
    return NextResponse.json(
      { error: notMigrated ? 'Page text storage needs to be set up before editing.'
        : validation ? message : 'Unable to save page text. Please try again.' },
      { status: validation ? 400 : notMigrated ? 503 : 500 }
    );
  }
}

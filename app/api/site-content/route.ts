import { revalidatePath, revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import { requireAuth } from '@/lib/auth';
import { CACHE_TAG_EVENTS } from '@/lib/db/queries-cache';
import { SITE_CONTENT_PAGES } from '@/lib/content/site-content';
import {
  CACHE_TAG_SITE_CONTENT,
  SiteContentConflictError,
  getSiteContent,
  getSiteContentHistoryEntry,
  isSiteContentWritable,
  listSiteContentHistory,
  updateSiteContent,
} from '@/lib/site-content';

function canWrite(role: string) {
  return role === 'admin' || role === 'editor';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const params = new URL(request.url).searchParams;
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
    let refreshPending = false;
    try {
      revalidateTag(CACHE_TAG_SITE_CONTENT);
      if (Object.keys(updates).some((key) => key.startsWith('shared.meeting.'))) {
        revalidateTag(CACHE_TAG_EVENTS);
      }
      // Shared copy appears in the root layout and across many public routes.
      revalidatePath('/', 'layout');
    } catch (error) {
      refreshPending = true;
      console.error('[SITE CONTENT CACHE REFRESH]', error);
    }
    return NextResponse.json({ values, refreshPending, updatedKeys: Object.keys(updates) });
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
    const notMigrated = /has not been migrated/i.test(message);
    if (!validation && !notMigrated) console.error('[SITE CONTENT POST]', error);
    return NextResponse.json(
      { error: validation || notMigrated ? message : 'Unable to save page text. Please try again.' },
      { status: validation ? 400 : notMigrated ? 503 : 500 }
    );
  }
}

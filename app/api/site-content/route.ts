import { revalidatePath, revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import { requireAuth } from '@/lib/auth';
import { CACHE_TAG_EVENTS } from '@/lib/db/queries-cache';
import {
  CACHE_TAG_SITE_CONTENT,
  SiteContentConflictError,
  getSiteContent,
  isSiteContentWritable,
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
    await requireAuth(request);
    const [values, writable] = await Promise.all([getSiteContent(), isSiteContentWritable()]);
    return NextResponse.json({ values, writable });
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
    if (!isRecord(body) || !isRecord(body.updates)) {
      return NextResponse.json({ error: 'Page text updates are required.' }, { status: 400 });
    }
    const { updates, expectedValues } = body;
    if (!isRecord(expectedValues) || !Object.keys(updates).every((key) => Object.prototype.hasOwnProperty.call(expectedValues, key))) {
      return NextResponse.json({ error: 'Reload the editor before saving page text.' }, { status: 400 });
    }

    const values = await updateSiteContent(updates, Number(user.sub), expectedValues, user.name || user.email);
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
    return NextResponse.json({ values, refreshPending });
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

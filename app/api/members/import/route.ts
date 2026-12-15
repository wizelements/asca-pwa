import { revalidateTag } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';

import { requireAuth } from '@/lib/auth';
import { CACHE_TAG_MEMBERS } from '@/lib/db/queries-cache';
import { importMemberNames, InvalidMemberList } from '@/lib/member-roster';

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (user.role !== 'admin' && user.role !== 'editor') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const result = await importMemberNames(await request.text(), user.name || user.email);
    revalidateTag(CACHE_TAG_MEMBERS);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof InvalidMemberList) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('[MEMBER IMPORT]', error);
    return NextResponse.json({ error: 'Unable to add names. You can try the same list again.' }, { status: 500 });
  }
}

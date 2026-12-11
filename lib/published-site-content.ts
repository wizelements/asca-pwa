import 'server-only';

import { cache } from 'react';
import type { Metadata } from 'next';
import { connection } from 'next/server';
import { getPageMetadata, getSiteContent } from '@/lib/site-content';

export const getPublishedSiteContent = cache(async () => {
  // Share one published snapshot across the metadata and page render.
  // A render that predates a publish cannot refill a shared HTML cache.
  await connection();
  return getSiteContent();
});

export async function getPublishedPageMetadata(pageId: string, alternates?: Metadata['alternates']): Promise<Metadata> {
  const metadata = getPageMetadata(pageId, await getPublishedSiteContent());
  return { ...metadata, ...(alternates && { alternates }) };
}

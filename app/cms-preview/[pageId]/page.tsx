import type { Metadata } from 'next';
import { cache } from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { requireAuth } from '@/lib/auth';
import { getPageMetadata } from '@/lib/site-content';
import { readSiteContentPreview } from '@/lib/site-content-drafts';
import Home from '@/components/public-pages/Home';
import About from '@/components/public-pages/About';
import Members from '@/components/public-pages/Members';
import GetInvolved from '@/components/public-pages/GetInvolved';
import SupportAsca from '@/components/public-pages/SupportAsca';
import WhereToFindUs from '@/components/public-pages/WhereToFindUs';
import Gallery from '@/components/public-pages/Gallery';
import HorsesPage from '@/components/public-pages/HorsesPage';
import ShareAscaPage from '@/components/public-pages/ShareAscaPage';

export const dynamic = 'force-dynamic';

const pageViews = new Map([
  ['home', Home], ['about', About], ['members', Members], ['get-involved', GetInvolved],
  ['support', SupportAsca], ['calendar', WhereToFindUs], ['gallery', Gallery],
  ['horses', HorsesPage], ['share', ShareAscaPage], ['meeting', Home], ['shared', Home],
]);

type PreviewProps = {
  params: Promise<{ pageId: string }>;
  searchParams: Promise<{ version?: string }>;
};

const getAuthorizedPreview = cache(async (pageId: string, version?: string) => {
  const Page = pageViews.get(pageId);
  if (!Page || typeof version !== 'string' || version.length !== 36) notFound();
  const requestHeaders = await headers();
  const editor = await requireAuth(new Request('http://localhost/cms-preview', {
    headers: { cookie: requestHeaders.get('cookie') ?? '' },
  })).catch(() => null);
  if (editor?.role !== 'editor' && editor?.role !== 'admin') notFound();

  const copy = await readSiteContentPreview(Number(editor.sub), pageId, version);
  if (!copy) notFound();
  return { Page, copy };
});

export async function generateMetadata({ params, searchParams }: PreviewProps): Promise<Metadata> {
  const { pageId } = await params;
  const { version } = await searchParams;
  const { copy } = await getAuthorizedPreview(pageId, version);
  return { ...getPageMetadata(pageId === 'shared' || pageId === 'meeting' ? 'home' : pageId, copy),
    robots: { index: false, follow: false } };
}

export default async function PreviewPage({ params, searchParams }: PreviewProps) {
  const { pageId } = await params;
  const { version } = await searchParams;
  const { Page, copy } = await getAuthorizedPreview(pageId, version);
  return (
    <>
      <Page previewCopy={copy} />
      <span hidden data-site-content-preview={version} />
    </>
  );
}

import { getPublishedPageMetadata } from '@/lib/published-site-content';
import GalleryView from '@/components/public-pages/Gallery';

// Reflect currently published and privacy-approved albums without stale gallery pages.
export const dynamic = 'force-dynamic';

export const generateMetadata = () => getPublishedPageMetadata("gallery");

export default function GalleryPage({ searchParams }: { searchParams?: Promise<{ page?: string; category?: string }> }) {
  return <GalleryView searchParams={searchParams} />;
}

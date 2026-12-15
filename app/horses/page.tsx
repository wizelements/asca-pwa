import { getPublishedPageMetadata } from '@/lib/published-site-content';
import HorsesPageView from '@/components/public-pages/HorsesPage';

export const generateMetadata = () => getPublishedPageMetadata("horses");

export default function HorsesPagePage({ searchParams }: { searchParams?: Promise<{ page?: string }> }) {
  return <HorsesPageView searchParams={searchParams} />;
}

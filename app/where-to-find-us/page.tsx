import { getPublishedPageMetadata } from '@/lib/published-site-content';
import WhereToFindUsView from '@/components/public-pages/WhereToFindUs';

export const revalidate = 60;

export const generateMetadata = () => getPublishedPageMetadata("calendar");

export default function WhereToFindUsPage() {
  return <WhereToFindUsView />;
}

import { getPublishedPageMetadata } from '@/lib/published-site-content';
import ShareAscaPageView from '@/components/public-pages/ShareAscaPage';

export const generateMetadata = () => getPublishedPageMetadata("share", { canonical: "/share" });

export default function ShareAscaPagePage() {
  return <ShareAscaPageView />;
}

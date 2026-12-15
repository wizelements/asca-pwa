import { getPublishedPageMetadata } from '@/lib/published-site-content';
import AboutView from '@/components/public-pages/About';

export const generateMetadata = () => getPublishedPageMetadata("about");

export default function AboutPage() {
  return <AboutView />;
}

import { getPublishedPageMetadata } from '@/lib/published-site-content';
import HomeView from '@/components/public-pages/Home';

export const generateMetadata = () => getPublishedPageMetadata("home");

export default function HomePage() {
  return <HomeView />;
}

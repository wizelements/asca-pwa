import { getPublishedPageMetadata } from '@/lib/published-site-content';
import SupportAscaView from '@/components/public-pages/SupportAsca';

export const generateMetadata = () => getPublishedPageMetadata("support");

export default function SupportAscaPage() {
  return <SupportAscaView />;
}

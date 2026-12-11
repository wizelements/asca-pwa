import { getPublishedPageMetadata } from '@/lib/published-site-content';
import MembersView from '@/components/public-pages/Members';

export const generateMetadata = () => getPublishedPageMetadata("members");

export default function MembersPage() {
  return <MembersView />;
}

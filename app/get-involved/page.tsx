import { getPublishedPageMetadata } from '@/lib/published-site-content';
import GetInvolvedView from '@/components/public-pages/GetInvolved';

export const generateMetadata = () => getPublishedPageMetadata("get-involved");

export default function GetInvolvedPage() {
  return <GetInvolvedView />;
}

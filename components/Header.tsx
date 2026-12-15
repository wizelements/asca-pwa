import PublicHeader from '@/components/PublicHeader';
import { NAV_LINKS } from '@/lib/content/site';
import { getPublishedSiteContent } from '@/lib/published-site-content';
import { siteText, type SiteContentValues } from '@/lib/site-content';

export default async function Header({ previewCopy }: { previewCopy?: SiteContentValues } = {}) {
  const values = previewCopy ?? await getPublishedSiteContent();
  const links = NAV_LINKS.map(({ id, href }) => ({
    href,
    label: siteText(values, `shared.header.nav.${id}`),
  }));

  return <PublicHeader links={links} preview={Boolean(previewCopy)} copy={{
    shortName: siteText(values, 'shared.header.shortName'),
    clubName: siteText(values, 'shared.header.clubName'),
    support: siteText(values, 'shared.header.nav.support'),
    shareLabel: siteText(values, 'shared.header.shareLabel'),
    shareHint: siteText(values, 'shared.header.shareHint'),
    follow: siteText(values, 'shared.header.follow'),
  }} />;
}

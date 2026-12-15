import Link from 'next/link';

import { getPublishedSiteContent } from '@/lib/published-site-content';
import { siteText, type SiteContentValues } from '@/lib/site-content';

export default async function ConnectLearnGiveCards({ previewCopy }: { previewCopy?: SiteContentValues } = {}) {
  const copy = previewCopy ?? await getPublishedSiteContent();
  const cards = [
    {
      title: siteText(copy, 'home.connect.title'),
      label: siteText(copy, 'home.connect.label'),
      body: siteText(copy, 'home.connect.body'),
    },
    {
      title: siteText(copy, 'home.learn.title'),
      label: siteText(copy, 'home.learn.label'),
      body: siteText(copy, 'home.learn.body'),
    },
    {
      title: siteText(copy, 'home.give.title'),
      label: siteText(copy, 'home.give.label'),
      body: siteText(copy, 'home.give.body'),
      href: siteText(copy, 'home.give.link'),
      cta: siteText(copy, 'home.give.cta'),
    },
  ];

  return (
    <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
      {cards.map((card) => (
        <div key={card.title} className="flex flex-col rounded-xl border border-brand-border-subtle bg-brand-bg-elevated p-6">
          <h3 className="text-xl font-bold text-brand-fg-primary">{card.title}</h3>
          <p className="mt-2 text-sm font-semibold text-brand-forest">
            {card.label}
          </p>
          <p className="mt-3 flex-1 text-sm leading-relaxed text-brand-fg-secondary">{card.body}</p>
          {card.href && card.cta && (
            <Link
              href={card.href}
              className="mt-5 inline-flex text-sm font-semibold text-brand-forest hover:text-brand-forest-muted"
            >
              {card.cta} →
            </Link>
          )}
        </div>
      ))}
    </div>
  );
}

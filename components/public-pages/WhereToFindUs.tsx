import { Suspense } from 'react';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import EventCalendar from '@/components/events/EventCalendar';
import { getCachedPublicEvents } from '@/lib/db/queries-cache';
import { getPublishedSiteContent } from '@/lib/published-site-content';
import { siteText, type SiteContentValues } from '@/lib/site-content';


export default async function WhereToFindUs({ previewCopy }: { previewCopy?: SiteContentValues } = {}) {
  const [events, copy] = await Promise.all([
    getCachedPublicEvents(),
    previewCopy ?? getPublishedSiteContent(),
  ]);

  return (
    <>
      <Header previewCopy={previewCopy} />
      <main className="min-h-screen bg-brand-bg-body">
        <section className="py-12 md:py-16">
          <div className="container text-center">
            <p className="section-label">{siteText(copy, 'calendar.label')}</p>
            <h1 className="section-title">{siteText(copy, 'calendar.title')}</h1>
            <p className="mx-auto max-w-3xl text-lg leading-relaxed text-brand-fg-secondary">
              {siteText(copy, 'calendar.body')}
            </p>
          </div>
        </section>
        <section className="pb-16">
          <div className="container">
            <Suspense fallback={<p role="status">Loading events…</p>}>
              <EventCalendar events={events} />
            </Suspense>
          </div>
        </section>
      </main>
      <Footer previewCopy={previewCopy} />
    </>
  );
}

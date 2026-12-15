'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import { getAdminToken, logout } from '@/components/AdminGuard';
import AdminPageHeader from '@/components/admin/AdminPageHeader';
import type { SiteContentDraft } from '@/lib/site-content-drafts';
import {
  SITE_CONTENT_PAGES,
  getDefaultSiteContent,
  type SiteContentFieldDefinition,
} from '@/lib/content/site-content';

type Values = Record<string, string | string[]>;
type HistoryEntry = {
  id: number;
  fieldKey: string;
  beforeValue: string | string[];
  afterValue: string | string[];
  actorName: string;
  restoredFrom: number | null;
  createdAt: number;
};

function valueForInput(value: string | string[] | undefined) {
  return Array.isArray(value) ? value.join('\n') : value || '';
}

export default function PageTextEditor({ fixedPageId }: { fixedPageId?: 'meeting' }) {
  const defaults = useMemo(() => getDefaultSiteContent(), []);
  const [values, setValues] = useState<Values>(defaults);
  const [savedValues, setSavedValues] = useState<Values>(defaults);
  const [selectedPageId, setSelectedPageId] = useState(fixedPageId ?? SITE_CONTENT_PAGES[0].id);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingPage, setSavingPage] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, SiteContentDraft>>({});
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ version: string; ready: boolean } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);

  useEffect(() => {
    const requestedPage = new URLSearchParams(window.location.search).get('page');
    if (!fixedPageId && requestedPage && SITE_CONTENT_PAGES.some((page) => page.id === requestedPage)) {
      setSelectedPageId(requestedPage);
    }
    void load();
    // defaults is stable by useMemo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async () => {
    setLoading(true);
    setLoadFailed(false);
    setError('');
    setConflict(false);
    setPreviewing(false);
    const token = getAdminToken();
    try {
      const res = await fetch('/api/site-content', {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 401) { logout(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to load page text.');
      if (data.writable === false) throw new Error('Page text, draft, and history storage need to be set up before editing. Contact the site administrator.');
      const next: Values = { ...defaults, ...(data.values || {}) };
      let personalDrafts: SiteContentDraft[] = [];
      if (data.canWrite === true) {
        const response = await fetch('/api/site-content?drafts=1', { cache: 'no-store' });
        if (response.status === 401) { await logout(); return; }
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Unable to load saved drafts.');
        personalDrafts = result.drafts;
      }
      setDrafts(Object.fromEntries(personalDrafts.map((draft) => [draft.pageId, draft])));
      setValues(Object.assign({}, next, ...personalDrafts.map((draft) => draft.updates)));
      setSavedValues(next);
      setCanWrite(data.canWrite === true);
    } catch (err) {
      setLoadFailed(true);
      setError(err instanceof Error ? err.message : 'Unable to load page text.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    setHistory([]);
    setHistoryHasMore(false);
    setHistoryLoading(true);
    setHistoryError('');
    fetch(`/api/site-content?historyPage=${encodeURIComponent(selectedPageId)}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Change history could not be loaded.');
        const result = await response.json();
        if (!cancelled) {
          setHistory(result.history);
          setHistoryHasMore(result.history.length === 50);
        }
      })
      .catch((caught: unknown) => {
        if (!cancelled) setHistoryError(caught instanceof Error ? caught.message : 'Change history could not be loaded.');
      })
      .finally(() => { if (!cancelled) setHistoryLoading(false); });
    return () => { cancelled = true; };
  }, [selectedPageId, savedValues]);

  const loadMoreHistory = async () => {
    const last = history[history.length - 1];
    if (!last || historyLoadingMore || savingPage) return;
    setHistoryLoadingMore(true);
    setHistoryError('');
    try {
      const response = await fetch(
        `/api/site-content?historyPage=${encodeURIComponent(selectedPageId)}&beforeId=${last.id}`,
        { cache: 'no-store' }
      );
      if (!response.ok) throw new Error('Earlier history could not be loaded.');
      const result = await response.json();
      setHistory((current) => [...current, ...result.history]);
      setHistoryHasMore(result.history.length === 50);
    } catch (caught) {
      setHistoryError(caught instanceof Error ? caught.message : 'Earlier history could not be loaded.');
    } finally {
      setHistoryLoadingMore(false);
    }
  };

  const restore = async (entry: HistoryEntry) => {
    if (savingPage || historyLoadingMore || !canWrite) return;
    if (!window.confirm('Restore the previous text and publish it on the website?')) return;
    setSavingPage(selectedPageId);
    setError('');
    setMessage('');
    setConflict(false);
    try {
      const response = await fetch('/api/site-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreRevisionId: entry.id }),
      });
      if (response.status === 401) { await logout(); return; }
      const result = await response.json().catch(() => ({}));
      if (response.status === 409) setConflict(true);
      if (!response.ok) throw new Error(result.error || 'Unable to restore page text.');
      const restored = { [entry.fieldKey]: result.values[entry.fieldKey] };
      setValues((current) => drafts[selectedPageId]?.updates[entry.fieldKey] !== undefined ||
        JSON.stringify(current[entry.fieldKey]) !== JSON.stringify(savedValues[entry.fieldKey])
        ? current : { ...current, ...restored });
      setSavedValues((current) => ({ ...current, ...restored }));
      setMessage(result.refreshPending
        ? 'Previous text restored. The public page may take longer to refresh. Please check again shortly.'
        : 'Previous text restored. Open the public page to confirm it.');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to restore page text.');
    } finally {
      setSavingPage('');
    }
  };

  const update = (field: SiteContentFieldDefinition, raw: string) => {
    setValues((current) => ({
      ...current,
      [field.key]: field.type === 'list'
        ? raw.split('\n').map((item) => item.trim()).filter(Boolean)
        : raw,
    }));
  };

  const isDirty = (pageId: string) => {
    const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
    return page?.sections.some((section) => section.fields.some(({ key }) =>
      JSON.stringify(values[key]) !== JSON.stringify(drafts[pageId]?.updates[key] ?? savedValues[key])
    )) ?? false;
  };

  const activeDraft = drafts[selectedPageId];
  const previewReady = previewResult?.ready && previewResult.version === activeDraft?.version;
  const hasUnsavedEdits = SITE_CONTENT_PAGES.some((page) => isDirty(page.id));

  useEffect(() => {
    if (!hasUnsavedEdits) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [hasUnsavedEdits]);

  const changeDraft = async (pageId: string, action: 'saveDraft' | 'publishDraft' | 'discardDraft') => {
    const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
    const draft = drafts[pageId];
    if (!page || savingPage || historyLoadingMore || !canWrite) return;
    const fields = page.sections.flatMap((section) => section.fields);
    const changed = fields.filter(({ key }) => JSON.stringify(values[key]) !== JSON.stringify(savedValues[key]));
    if (action === 'publishDraft' && (!draft || !previewing || !previewReady || isDirty(pageId))) return;
    if (action === 'discardDraft' && (!draft || !window.confirm('Discard this saved draft and its unsaved edits?'))) return;
    if (action === 'saveDraft' && !isDirty(pageId)) return;
    // Saving a draft after reverting every field removes the empty draft.
    const requestAction = action === 'saveDraft' && changed.length === 0 ? 'discardDraft' : action;
    if (requestAction === 'discardDraft' && !draft) return;
    setSavingPage(pageId);
    setMessage('');
    setError('');
    setConflict(false);
    try {
      const res = await fetch('/api/site-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: requestAction, pageId, version: draft?.version ?? null,
          ...(requestAction === 'saveDraft' && {
            updates: Object.fromEntries(changed.map(({ key }) => [key, values[key]])),
            expectedValues: Object.fromEntries(changed.map(({ key }) => [key, savedValues[key]])),
          }),
        }),
      });
      if (res.status === 401) { logout(); return; }
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) setConflict(true);
      if (!res.ok) throw new Error(data.error || 'Unable to update this draft.');
      setPreviewing(false);
      if (requestAction === 'saveDraft') {
        const next: SiteContentDraft = data.draft;
        const draftPage = Object.fromEntries(fields.map(({ key }) => [key, next.updates[key] ?? savedValues[key]]));
        setDrafts((current) => ({ ...current, [pageId]: next }));
        setValues((current) => ({ ...current, ...draftPage }));
        setMessage('Draft saved. Open Preview draft to review the changes.');
        return;
      }
      setDrafts(({ [pageId]: removed, ...current }) => current);
      const next: Values = { ...defaults, ...(data.values || {}) };
      const savedPage = Object.fromEntries(fields.map(({ key }) => [key, next[key]]));
      // Other pages keep both their unsaved edits and the values those edits started from.
      setValues((current) => ({ ...current, ...savedPage }));
      setSavedValues((current) => ({ ...current, ...savedPage }));
      setMessage(requestAction === 'discardDraft' ? 'Draft discarded.' : data.refreshPending
        ? `${page.label} text published. The public page may take longer to refresh.`
        : `${page.label} text published. Open the public page to verify the change.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save page text.');
    } finally {
      setSavingPage('');
    }
  };

  const restorePageDefaults = (pageId: string) => {
    const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
    if (!page) return;
    const next = { ...values };
    for (const section of page.sections) {
      for (const field of section.fields) {
        next[field.key] = Array.isArray(field.defaultValue)
          ? [...field.defaultValue]
          : field.defaultValue;
      }
    }
    setValues(next);
    setMessage('Defaults loaded into the editor. Save a draft to review them.');
    setError('');
  };

  const changePage = (pageId: string) => {
    if (pageId === selectedPageId) return;
    if (isDirty(selectedPageId) && !window.confirm('You have unsaved page text. Switch pages without saving? Your edits will remain in this browser until you leave.')) return;
    setSelectedPageId(pageId);
    setPreviewing(false);
    setMessage('');
    setError('');
    setConflict(false);
  };

  if (loading) return <p className="p-8 text-admin-fg-muted" role="status">Loading page text…</p>;
  if (loadFailed) return (
    <section role="alert" className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-900">
      <h1 className="text-xl font-bold">Page text could not be loaded</h1>
      <p className="mt-2">{error} No content was changed. Please retry instead of editing fallback values.</p>
      <button type="button" className="btn-admin-secondary mt-4" onClick={() => void load()}>Retry loading text</button>
    </section>
  );

  return (
    <>
      <AdminPageHeader
        title={fixedPageId ? 'Monthly Meeting' : 'Page Text'}
        subtitle={fixedPageId
          ? 'Change when and where ASCA meets. The recurring callout appears on the homepage and About page.'
          : 'Edit visitor-facing wording. Use the dedicated tools for events, albums, horse profiles, members, images, social links, and donation handles.'}
      />

      <div className="space-y-6">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
          {fixedPageId
            ? <>Save and preview the draft before publishing. Manage individual calendar listings in <Link href="/admin/events" className="font-semibold underline">Events</Link>.</>
            : canWrite ? <><strong>Safe text only.</strong> Use plain text and simple lists. Edit photos and other managed content in their own tools.</>
            : <strong>You can view published page text and change history.</strong>}
        </div>

        {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}
        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
          {conflict && <button type="button" className="btn-admin-secondary ml-2" onClick={() => {
            if (window.confirm('Reload the latest text and discard unsaved edits in this editor?')) void load();
          }}>Reload latest text</button>}
        </div>}

        {!fixedPageId && <div className="rounded-2xl border border-admin-border-subtle bg-admin-surface p-5 shadow-sm">
          <label htmlFor="admin-page-choice" className="block text-base font-bold text-admin-fg-primary">Which website page would you like to edit?</label>
          {canWrite && <p className="mt-1 text-sm text-admin-fg-secondary">Choose a page, save your draft, then preview and publish it.</p>}
          <select id="admin-page-choice" className="form-input mt-3 w-full max-w-xl" value={selectedPageId} disabled={Boolean(savingPage) || historyLoadingMore} onChange={(event) => changePage(event.target.value)}>
            {SITE_CONTENT_PAGES.map((page) => <option value={page.id} key={page.id}>{page.label}{isDirty(page.id) ? ' — unsaved' : ''}</option>)}
          </select>
          {isDirty(selectedPageId) && <p role="status" className="mt-3 text-sm font-semibold text-amber-800">Save your unsaved edits before leaving this page.</p>}
        </div>}

        {SITE_CONTENT_PAGES.filter((page) => page.id === selectedPageId).map((page) => (
          <section key={page.id} data-page-id={page.id} className="rounded-2xl border border-admin-border-subtle bg-admin-surface shadow-sm">
            <div className="flex flex-col gap-3 border-b border-admin-border-subtle p-5 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-xl font-bold text-admin-fg-primary">{fixedPageId ? 'Meeting details' : page.label}</h2>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-admin-fg-secondary">{page.description}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {fixedPageId ? <>
                  <Link href="/" target="_blank" rel="noopener noreferrer" className="btn-admin-secondary">Check homepage ↗</Link>
                  <Link href="/about" target="_blank" rel="noopener noreferrer" className="btn-admin-secondary">Check About page ↗</Link>
                  <Link href="#page-text-history" className="btn-admin-secondary">View meeting change history</Link>
                </> : <Link href={page.publicPath} target="_blank" rel="noopener noreferrer" className="btn-admin-secondary">
                  View published page ↗
                </Link>}
                <button type="button" onClick={() => restorePageDefaults(page.id)} disabled={!canWrite || Boolean(savingPage)} className="btn-admin-secondary">
                  Restore defaults
                </button>
                <button
                  type="button"
                  onClick={() => void changeDraft(page.id, 'saveDraft')}
                  disabled={!canWrite || Boolean(savingPage) || historyLoadingMore || !isDirty(page.id)}
                  className="btn-admin-primary disabled:opacity-50"
                >
                  Save draft
                </button>
                {activeDraft && (
                  <>
                    <button type="button" className="btn-admin-secondary"
                      disabled={Boolean(savingPage) || isDirty(page.id)}
                      aria-expanded={previewing} aria-controls="page-text-preview"
                      onClick={() => {
                        setPreviewResult(null);
                        setPreviewing((open) => !open);
                      }}>
                      {previewing ? 'Close preview' : 'Preview draft'}
                    </button>
                    <button type="button" className="btn-admin-secondary"
                      disabled={Boolean(savingPage) || historyLoadingMore}
                      onClick={() => void changeDraft(page.id, 'discardDraft')}>Discard draft</button>
                  </>
                )}
              </div>
            </div>

            {previewing && activeDraft && (
              <section id="page-text-preview" aria-labelledby="page-text-preview-heading" className="border-b border-admin-border-subtle p-5">
                <h3 id="page-text-preview-heading" className="text-lg font-bold">Preview draft</h3>
                <p className="mt-1 text-sm">Review the text changes before publishing.</p>
                <iframe
                  className="mt-4 h-[32rem] w-full rounded-xl border border-admin-border-subtle bg-white"
                  title={`Private preview of ${page.label}`}
                  sandbox=""
                  src={`/cms-preview/${encodeURIComponent(page.id)}?version=${encodeURIComponent(activeDraft.version)}`}
                  onLoad={async (event) => {
                    const frame = event.currentTarget;
                    const version = activeDraft.version;
                    let ready = false;
                    try {
                      // The sandboxed frame is opaque to the editor. Verify the same private URL independently.
                      const response = await fetch(frame.src, { cache: 'no-store' });
                      ready = response.ok && (await response.text()).includes(`data-site-content-preview="${version}"`);
                    } catch {
                      // Leave publishing disabled when the preview cannot be confirmed.
                    }
                    if (frame.isConnected) setPreviewResult({ version, ready });
                  }}
                />
                {previewResult?.version === activeDraft.version && !previewResult.ready && (
                  <p role="alert" className="mt-3 text-sm text-red-800">Preview could not load. Close it and open Preview draft to try again.</p>
                )}
                <dl className="mt-4 space-y-3">
                  {page.sections.flatMap((section) => section.fields
                    .filter(({ key }) => activeDraft.updates[key] !== undefined)
                    .map(({ key, label }) => (
                      <div key={key} className="rounded-xl bg-admin-bg-body p-3">
                        <dt className="font-semibold">{section.label} · {label}</dt>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-sm">
                          <span className="font-semibold">Published</span> {valueForInput(savedValues[key])}
                        </dd>
                        <dd className="mt-1 whitespace-pre-wrap break-words text-sm">
                          <span className="font-semibold">Draft</span> {valueForInput(activeDraft.updates[key])}
                        </dd>
                      </div>
                    )))}
                </dl>
                <button type="button" className="btn-admin-primary mt-4"
                  disabled={!previewReady || Boolean(savingPage) || historyLoadingMore || isDirty(page.id)}
                  onClick={() => void changeDraft(page.id, 'publishDraft')}>Publish draft</button>
              </section>
            )}

            <div className="grid gap-6 p-5 xl:grid-cols-2">
              {page.sections.map((section) => (
                <div key={section.label} className="rounded-xl bg-admin-bg-body p-4">
                  <h3 className="font-bold text-admin-fg-primary">{section.label}</h3>
                  <div className="mt-4 space-y-4">
                    {section.fields.map((field) => {
                      const display = valueForInput(values[field.key]);
                      return (
                        <label key={field.key} className="block">
                          <span className="text-sm font-semibold text-admin-fg-secondary">{field.label}</span>
                          {field.type === 'text' || field.type === 'link' ? (
                            <input
                              type="text"
                              inputMode={field.type === 'link' ? 'url' : undefined}
                              value={display}
                              maxLength={field.maxLength}
                              disabled={!canWrite || Boolean(savingPage)}
                              onChange={(event) => update(field, event.target.value)}
                              className="form-input mt-1 w-full"
                            />
                          ) : (
                            <textarea
                              rows={field.type === 'list' ? Math.max(3, Math.min(8, (values[field.key] as string[] | undefined)?.length || 3)) : 4}
                              value={display}
                              maxLength={field.type === 'list' ? undefined : field.maxLength}
                              disabled={!canWrite || Boolean(savingPage)}
                              onChange={(event) => update(field, event.target.value)}
                              className="form-input mt-1 w-full"
                            />
                          )}
                          <span className="mt-1 block text-xs leading-5 text-admin-fg-muted">
                            {field.type === 'list'
                              ? field.help || `One item per line · up to ${field.maxLength} characters per item.`
                              : field.help || `Up to ${field.maxLength} characters.`}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}

        <section id="page-text-history" className="scroll-mt-24 rounded-2xl border border-admin-border-subtle bg-admin-surface p-5">
          <h2 className="text-xl font-bold text-admin-fg-primary">Change history</h2>
          <p className="mt-2 text-sm text-admin-fg-secondary">Recent changes to this page appear here after history is enabled. Restoring changes the public website.</p>
          {historyLoading && <p role="status" className="mt-3">Loading history…</p>}
          {historyError && <p role="alert" className="mt-3 text-red-800">{historyError}</p>}
          {!historyLoading && !historyError && history.length === 0 && <p className="mt-3">No recorded changes yet.</p>}
          <ul className="mt-4 space-y-4">
            {history.map((entry) => {
              const page = SITE_CONTENT_PAGES.find((item) => item.id === selectedPageId);
              const field = page?.sections.flatMap((section) => section.fields).find((item) => item.key === entry.fieldKey);
              return (
                <li key={entry.id} data-history-id={entry.id} className="rounded-xl border border-admin-border-subtle p-4">
                  <p className="font-semibold">{field?.label || entry.fieldKey}</p>
                  <p className="mt-1 text-sm text-admin-fg-secondary">{entry.actorName} · {new Date(entry.createdAt * 1000).toLocaleString()}{entry.restoredFrom ? ' · restored' : ''}</p>
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm"><strong>Previous:</strong> {valueForInput(entry.beforeValue)}</p>
                  <p className="mt-2 whitespace-pre-wrap break-words text-sm"><strong>Published:</strong> {valueForInput(entry.afterValue)}</p>
                  {canWrite && <button type="button" className="btn-admin-secondary mt-3" disabled={Boolean(savingPage) || historyLoadingMore} onClick={() => void restore(entry)}>Restore previous text</button>}
                </li>
              );
            })}
          </ul>
          {historyHasMore && <button type="button" className="btn-admin-secondary mt-4" disabled={historyLoadingMore} onClick={() => void loadMoreHistory()}>{historyLoadingMore ? 'Loading…' : 'Load earlier changes'}</button>}
        </section>
      </div>
    </>
  );
}

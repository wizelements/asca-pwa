'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import { getAdminToken, logout } from '@/components/AdminGuard';
import AdminPageHeader from '@/components/admin/AdminPageHeader';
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

export default function AdminPageText() {
  const defaults = useMemo(() => getDefaultSiteContent(), []);
  const [values, setValues] = useState<Values>(defaults);
  const [savedValues, setSavedValues] = useState<Values>(defaults);
  const [selectedPageId, setSelectedPageId] = useState(SITE_CONTENT_PAGES[0].id);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingPage, setSavingPage] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [canWrite, setCanWrite] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyError, setHistoryError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false);
  const [historyHasMore, setHistoryHasMore] = useState(false);

  useEffect(() => {
    const requestedPage = new URLSearchParams(window.location.search).get('page');
    if (requestedPage && SITE_CONTENT_PAGES.some((page) => page.id === requestedPage)) {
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
    const token = getAdminToken();
    try {
      const res = await fetch('/api/site-content', {
        cache: 'no-store',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.status === 401) { logout(); return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to load page text.');
      if (data.writable === false) throw new Error('Page text and history storage need to be set up before editing. Contact the site administrator.');
      const next: Values = { ...defaults, ...(data.values || {}) };
      setValues(next);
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
    if (!last || historyLoadingMore) return;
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
      setValues((current) => ({ ...current, ...restored }));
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

  const pageUpdates = (pageId: string) => {
    const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
    if (!page) return {};
    const keys = page.sections.flatMap((section) => section.fields.map((field) => field.key));
    return Object.fromEntries(keys
      .filter((key) => JSON.stringify(values[key]) !== JSON.stringify(savedValues[key]))
      .map((key) => [key, values[key]]));
  };

  const isDirty = (pageId: string) => Object.keys(pageUpdates(pageId)).length > 0;

  const save = async (pageId: string) => {
    const page = SITE_CONTENT_PAGES.find((item) => item.id === pageId);
    const updates = pageUpdates(pageId);
    if (!page || savingPage || historyLoadingMore || Object.keys(updates).length === 0) return;

    const token = getAdminToken();
    const expectedValues = Object.fromEntries(Object.keys(updates).map((key) => [key, savedValues[key]]));
    setSavingPage(pageId);
    setMessage('');
    setError('');
    setConflict(false);
    try {
      const res = await fetch('/api/site-content', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ updates, expectedValues }),
      });
      if (res.status === 401) { logout(); return; }
      const data = await res.json().catch(() => ({}));
      if (res.status === 409) setConflict(true);
      if (!res.ok) throw new Error(data.error || 'Unable to save page text.');
      const next: Values = { ...defaults, ...(data.values || {}) };
      const keys = page.sections.flatMap((section) => section.fields.map((field) => field.key));
      const savedPage = Object.fromEntries(keys.map((key) => [key, next[key]]));
      // Other pages keep both their unsaved edits and the values those edits started from.
      setValues((current) => ({ ...current, ...savedPage }));
      setSavedValues((current) => ({ ...current, ...savedPage }));
      setMessage(data.refreshPending
        ? `${page.label} text saved. The public page may take longer to refresh. Please check it again shortly.`
        : `${page.label} text saved. Open the public page to verify it in context.`);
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
    setMessage('Defaults restored in the editor. Save this page to publish them.');
    setError('');
  };

  const changePage = (pageId: string) => {
    if (pageId === selectedPageId) return;
    if (isDirty(selectedPageId) && !window.confirm('You have unsaved page text. Switch pages without saving? Your edits will remain in this browser until you leave.')) return;
    setSelectedPageId(pageId);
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
        title="Page Text"
        subtitle="Edit visitor-facing wording without touching code. Each group names the public page affected; dynamic records such as Events, Gallery Albums, Horses, Members, images, social links, and donation handles stay in their dedicated editors."
      />

      <div className="space-y-6">
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-950">
          <strong>Safe text only.</strong> These fields accept plain text and simple lists—no HTML, scripts, URLs, or layout code. Saving changes the wording, not the structure of the site.
        </div>

        {message && <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800">{message}</div>}
        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
          {conflict && <button type="button" className="btn-admin-secondary ml-2" onClick={() => {
            if (window.confirm('Reload the latest text and discard unsaved edits in this editor?')) void load();
          }}>Reload latest text</button>}
        </div>}

        <div className="rounded-2xl border border-admin-border-subtle bg-admin-surface p-5 shadow-sm">
          <label htmlFor="admin-page-choice" className="block text-base font-bold text-admin-fg-primary">Which website page would you like to edit?</label>
          <p className="mt-1 text-sm text-admin-fg-secondary">Choose one page. Only its text fields are shown below. Save, then verify the corresponding public page.</p>
          <select id="admin-page-choice" className="form-input mt-3 w-full max-w-xl" value={selectedPageId} disabled={Boolean(savingPage) || historyLoadingMore} onChange={(event) => changePage(event.target.value)}>
            {SITE_CONTENT_PAGES.map((page) => <option value={page.id} key={page.id}>{page.label}{isDirty(page.id) ? ' — unsaved' : ''}</option>)}
          </select>
          {isDirty(selectedPageId) && <p role="status" className="mt-3 text-sm font-semibold text-amber-800">Unsaved edits on this page. Use Save page text before leaving the workspace.</p>}
        </div>

        {SITE_CONTENT_PAGES.filter((page) => page.id === selectedPageId).map((page) => (
          <section key={page.id} data-page-id={page.id} className="rounded-2xl border border-admin-border-subtle bg-admin-surface shadow-sm">
            <div className="flex flex-col gap-3 border-b border-admin-border-subtle p-5 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <h2 className="text-xl font-bold text-admin-fg-primary">{page.label}</h2>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-admin-fg-secondary">{page.description}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href={page.publicPath} target="_blank" rel="noopener noreferrer" className="btn-admin-secondary">
                  View public page ↗
                </Link>
                <button type="button" onClick={() => restorePageDefaults(page.id)} disabled={Boolean(savingPage)} className="btn-admin-secondary">
                  Restore defaults
                </button>
                <button
                  type="button"
                  onClick={() => void save(page.id)}
                  disabled={!canWrite || Boolean(savingPage) || historyLoadingMore || !isDirty(page.id)}
                  className="btn-admin-primary disabled:opacity-50"
                >
                  {savingPage === page.id ? 'Saving…' : isDirty(page.id) ? 'Save page text' : 'Saved'}
                </button>
              </div>
            </div>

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
                          {field.type === 'text' ? (
                            <input
                              type="text"
                              value={display}
                              maxLength={field.maxLength}
                              disabled={Boolean(savingPage)}
                              onChange={(event) => update(field, event.target.value)}
                              className="form-input mt-1 w-full"
                            />
                          ) : (
                            <textarea
                              rows={field.type === 'list' ? Math.max(3, Math.min(8, (values[field.key] as string[] | undefined)?.length || 3)) : 4}
                              value={display}
                              maxLength={field.type === 'list' ? undefined : field.maxLength}
                              disabled={Boolean(savingPage)}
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

        <section className="rounded-2xl border border-admin-border-subtle bg-admin-surface p-5">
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

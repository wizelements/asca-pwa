import 'server-only';

import type { Metadata } from 'next';
import type { Client, Transaction } from '@libsql/client/http';

import { getDb, withTransaction } from '@/lib/db';
import { logActivity } from '@/lib/db/queries';
import {
  SITE_CONTENT_FIELD_MAP,
  SITE_CONTENT_PAGES,
  getDefaultSiteContent,
  type SiteContentFieldDefinition,
} from '@/lib/content/site-content';

export type SiteContentValues = Record<string, string | string[]>;
const publicDestinationPaths = new Set(SITE_CONTENT_PAGES.map(({ publicPath }) => publicPath));

function isPublicContentLink(value: string): boolean {
  if (!/^\/(?!\/)/.test(value) || /[\\\s\p{Cc}]|%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/iu.test(value)) return false;
  const pathname = new URL(value, 'https://asca.invalid').pathname.replace(/\/$/, '') || '/';
  return publicDestinationPaths.has(pathname) || /^\/(gallery|horses)\/[a-z0-9-]+$/i.test(pathname);
}

export interface SiteContentHistoryEntry {
  id: number;
  fieldKey: string;
  beforeValue: string | string[];
  afterValue: string | string[];
  actorName: string;
  restoredFrom: number | null;
  createdAt: number;
}

export class SiteContentConflictError extends Error {
  constructor(message = 'Someone changed this text after you opened it. Your edits are still here. Copy them before reloading the latest text.') {
    super(message);
  }
}

function decodeValue(field: SiteContentFieldDefinition, value: string): string | string[] {
  if (field.type !== 'list') return value;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : field.defaultValue;
  } catch {
    return field.defaultValue;
  }
}

function encodeValue(field: SiteContentFieldDefinition, value: string | string[]): string {
  return field.type === 'list' ? JSON.stringify(value) : String(value);
}

function isMissingTableError(error: unknown) {
  return error instanceof Error && /no such table:\s*site_content/i.test(error.message);
}

export async function readSiteContent(db: Pick<Client, 'execute'>): Promise<SiteContentValues> {
  const defaults = getDefaultSiteContent();
  const result = await db.execute('SELECT key, value FROM site_content');
  for (const row of result.rows) {
    const key = String(row.key);
    const field = SITE_CONTENT_FIELD_MAP.get(key);
    if (field) defaults[key] = decodeValue(field, String(row.value ?? ''));
  }
  return defaults;
}

export async function getSiteContent(): Promise<SiteContentValues> {
  try {
    return await readSiteContent(getDb());
  } catch (error) {
    // PR previews created before the additive production migration must still
    // render safely from code defaults. Writes never silently fall back.
    if (isMissingTableError(error)) return getDefaultSiteContent();
    throw error;
  }
}

/** Check whether this deployment can persist administrator text edits. */
export async function isSiteContentWritable(): Promise<boolean> {
  try {
    await getDb().execute('SELECT 1 FROM site_content LIMIT 1');
    await getDb().execute('SELECT 1 FROM site_content_history LIMIT 1');
    await getDb().execute('SELECT 1 FROM site_content_drafts LIMIT 1');
    return true;
  } catch (error) {
    if (error instanceof Error && /no such table:\s*site_content(?:_history|_drafts)?\b/i.test(error.message)) return false;
    throw error;
  }
}

function parseHistoryRow(row: Record<string, unknown>): SiteContentHistoryEntry {
  const fieldKey = String(row.field_key);
  const field = SITE_CONTENT_FIELD_MAP.get(fieldKey);
  if (!field) throw new Error('Unknown page text field in history.');
  return {
    id: Number(row.id),
    fieldKey,
    beforeValue: decodeValue(field, String(row.before_value)),
    afterValue: decodeValue(field, String(row.after_value)),
    actorName: String(row.actor_name),
    restoredFrom: row.restored_from == null ? null : Number(row.restored_from),
    createdAt: Number(row.created_at),
  };
}

export async function listSiteContentHistory(keys: string[], beforeId?: number): Promise<SiteContentHistoryEntry[]> {
  if (!keys.length) return [];
  const result = await getDb().execute({
    sql: `SELECT * FROM site_content_history WHERE field_key IN (${keys.map(() => '?').join(', ')})
          ${beforeId ? 'AND id < ?' : ''}
          ORDER BY id DESC LIMIT 50`,
    args: beforeId ? [...keys, beforeId] : keys,
  });
  return result.rows.map((row) => parseHistoryRow(row));
}

export async function getSiteContentHistoryEntry(id: number): Promise<SiteContentHistoryEntry | null> {
  const result = await getDb().execute({ sql: 'SELECT * FROM site_content_history WHERE id = ?', args: [id] });
  return result.rows.length ? parseHistoryRow(result.rows[0]) : null;
}

export function getPageMetadata(pageId: string, copy: SiteContentValues): Metadata {
  const title = siteText(copy, `seo.${pageId}.title`);
  return { title: { absolute: title }, description: siteText(copy, `seo.${pageId}.description`) };
}

function validateValue(field: SiteContentFieldDefinition, value: unknown): string | string[] {
  const containsMarkup = (text: string) => /<\s*(?:[a-z]|[/!?]\s*[a-z-])/i.test(text);
  if (field.type === 'list') {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
      throw new Error(`${field.label} must be a list of text items.`);
    }
    const cleaned = value.map((item) => item.trim()).filter(Boolean);
    if (cleaned.length === 0) throw new Error(`${field.label} needs at least one item.`);
    if (cleaned.length > 30) throw new Error(`${field.label} has too many items.`);
    if (cleaned.some(containsMarkup)) throw new Error(`${field.label} must be plain text without HTML.`);
    if (cleaned.some((item) => item.length > field.maxLength)) {
      throw new Error(`${field.label} items must be ${field.maxLength} characters or fewer.`);
    }
    if (field.key === 'about.officers.items') {
      for (const item of cleaned) {
        const [role = '', name = '', flag = ''] = item.split('|').map((part) => part.trim());
        if (!role || !name || (flag && !/^(founding|founder|yes)$/i.test(flag))) {
          throw new Error('Each officer must use: Role | Name | founding. The founding marker is optional.');
        }
      }
    }
    return cleaned;
  }

  if (typeof value !== 'string') throw new Error(`${field.label} must be text.`);
  const cleaned = value.trim();
  if (!cleaned) throw new Error(`${field.label} cannot be blank.`);
  if (containsMarkup(cleaned)) throw new Error(`${field.label} must be plain text without HTML.`);
  if (field.type === 'link' && !isPublicContentLink(cleaned)) {
    throw new Error(`${field.label} must be a public ASCA website path.`);
  }
  if (cleaned.length > field.maxLength) {
    throw new Error(`${field.label} must be ${field.maxLength} characters or fewer.`);
  }
  return cleaned;
}

export function validateSiteContentUpdates(updates: Record<string, unknown>) {
  const entries = Object.entries(updates);
  if (entries.length === 0) throw new Error('No page text changes were provided.');
  if (entries.length > 80) throw new Error('Too many page text changes in one request.');

  return entries.map(([key, value]) => {
    const field = SITE_CONTENT_FIELD_MAP.get(key);
    if (!field) throw new Error(`Unknown page text field: ${key}`);
    return { key, field, value: validateValue(field, value) };
  });

}

export async function commitSiteContent(
  tx: Transaction,
  validated: ReturnType<typeof validateSiteContentUpdates>,
  { updatedBy, expectedValues, activityUser, restoredFrom }: {
    updatedBy?: number;
    expectedValues?: Record<string, unknown>;
    activityUser?: string;
    restoredFrom?: number;
  }
): Promise<SiteContentValues> {
  const current = await readSiteContent(tx);
  for (const { key } of validated) {
    if (expectedValues && JSON.stringify(expectedValues[key]) !== JSON.stringify(current[key])) {
      throw new SiteContentConflictError();
    }
  }
  await tx.batch(validated.map((item) => ({
    sql: `INSERT INTO site_content (key, value, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, unixepoch(), unixepoch())
          ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_by = excluded.updated_by,
            updated_at = unixepoch()`,
    args: [item.key, encodeValue(item.field, item.value), updatedBy ?? null],
  })));

  if (activityUser) {
    const historyStatements = validated
      .filter(({ key, value }) => JSON.stringify(current[key]) !== JSON.stringify(value))
      .map(({ key, field, value }) => ({
        sql: `INSERT INTO site_content_history
              (field_key, before_value, after_value, actor_id, actor_name, restored_from)
              VALUES (?, ?, ?, ?, ?, ?)`,
        args: [key, encodeValue(field, current[key]), encodeValue(field, value),
          updatedBy ?? null, activityUser, restoredFrom ?? null],
      }));
    if (historyStatements.length) await tx.batch(historyStatements);
    await logActivity('site-content', 'Updated public page text', activityUser, tx);
  }
  for (const { key, value } of validated) current[key] = value;
  return current;
}

export async function updateSiteContent(
  updates: Record<string, unknown>,
  updatedBy?: number,
  expectedValues?: Record<string, unknown>,
  activityUser?: string,
  restoredFrom?: number
): Promise<SiteContentValues> {
  const validated = validateSiteContentUpdates(updates);
  try {
    return await withTransaction((tx) => commitSiteContent(tx, validated, {
      updatedBy, expectedValues, activityUser, restoredFrom,
    }));
  } catch (error) {
    if (error instanceof Error && /no such table:\s*site_content(?:_history)?/i.test(error.message)) {
      throw new Error('Page text storage has not been migrated in this environment yet.');
    }
    throw error;
  }
}


export function siteText(values: SiteContentValues, key: string): string {
  const field = SITE_CONTENT_FIELD_MAP.get(key);
  const fallback = field && typeof field.defaultValue === 'string' ? field.defaultValue : '';
  const value = values[key];
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function siteList(values: SiteContentValues, key: string): string[] {
  const field = SITE_CONTENT_FIELD_MAP.get(key);
  const fallback = field && Array.isArray(field.defaultValue) ? field.defaultValue : [];
  const value = values[key];
  return Array.isArray(value) && value.length > 0 ? value : [...fallback];
}

import 'server-only';

import { unstable_cache } from 'next/cache';
import type { Client } from '@libsql/client/http';

import { getDb, withTransaction } from '@/lib/db';
import { logActivity } from '@/lib/db/queries';
import {
  SITE_CONTENT_FIELD_MAP,
  getDefaultSiteContent,
  type SiteContentFieldDefinition,
} from '@/lib/content/site-content';

export const CACHE_TAG_SITE_CONTENT = 'site-content';

export type SiteContentValues = Record<string, string | string[]>;

export class SiteContentConflictError extends Error {
  constructor() {
    super('Someone changed this text after you opened it. Your edits are still here. Copy them before reloading the latest text.');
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

async function readSiteContent(db: Pick<Client, 'execute'>): Promise<SiteContentValues> {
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
    return true;
  } catch (error) {
    if (isMissingTableError(error)) return false;
    throw error;
  }
}

export const getCachedSiteContent = unstable_cache(
  async () => getSiteContent(),
  ['site-content-public-v1'],
  { revalidate: 60, tags: [CACHE_TAG_SITE_CONTENT] }
);

function validateValue(field: SiteContentFieldDefinition, value: unknown): string | string[] {
  if (field.type === 'list') {
    if (!Array.isArray(value)) throw new Error(`${field.label} must be a list.`);
    const cleaned = value
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
    if (cleaned.length === 0) throw new Error(`${field.label} needs at least one item.`);
    if (cleaned.length > 30) throw new Error(`${field.label} has too many items.`);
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
  if (cleaned.length > field.maxLength) {
    throw new Error(`${field.label} must be ${field.maxLength} characters or fewer.`);
  }
  return cleaned;
}

export async function updateSiteContent(
  updates: Record<string, unknown>,
  updatedBy?: number,
  expectedValues?: Record<string, unknown>,
  activityUser?: string
): Promise<SiteContentValues> {
  const entries = Object.entries(updates);
  if (entries.length === 0) throw new Error('No page text changes were provided.');
  if (entries.length > 80) throw new Error('Too many page text changes in one request.');

  const validated = entries.map(([key, value]) => {
    const field = SITE_CONTENT_FIELD_MAP.get(key);
    if (!field) throw new Error(`Unknown page text field: ${key}`);
    return { key, field, value: validateValue(field, value) };
  });

  const statements = validated.map((item) => ({
    sql: `INSERT INTO site_content (key, value, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, unixepoch(), unixepoch())
          ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_by = excluded.updated_by,
            updated_at = unixepoch()`,
    args: [item.key, encodeValue(item.field, item.value), updatedBy ?? null],
  }));

  try {
    if (!expectedValues && !activityUser) {
      await getDb().batch(statements, 'write');
      return await getSiteContent();
    }

    return await withTransaction(async (tx) => {
      const current = await readSiteContent(tx);
      for (const { key } of validated) {
        if (expectedValues && JSON.stringify(expectedValues[key]) !== JSON.stringify(current[key])) {
          throw new SiteContentConflictError();
        }
      }
      await tx.batch(statements);
      if (activityUser) {
        await logActivity('site-content', 'Updated public page text', activityUser, tx);
      }
      for (const { key, value } of validated) current[key] = value;
      return current;
    });
  } catch (error) {
    if (isMissingTableError(error)) {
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

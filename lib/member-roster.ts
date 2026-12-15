import { getDb } from './db.ts';
import { withTransaction } from './gallery/services/db.ts';

const INITIAL_COUNT_KEY = 'members.initial_count';
const ACTIVE_COUNT = 'SELECT COUNT(*) FROM members WHERE is_active = 1';

export class InvalidMemberList extends Error {}

function normalizeName(value: string) {
  return value.trim().replace(/\s+/g, ' ').normalize('NFC');
}

function memberNameKey(value: string) {
  return normalizeName(value).toLowerCase();
}

function parseMemberNames(list: string): string[] {
  if (list.length > 32_000) throw new InvalidMemberList('The list is too large. Upload up to 250 names at a time.');
  const names = list.split(/\r\n?|\n/).map((line) => {
    const trimmed = line.trim();
    const quoted = /^"([^"]*(?:""[^"]*)*)"$/.exec(trimmed);
    return normalizeName(quoted ? quoted[1].replace(/""/g, '"') : trimmed);
  }).filter(Boolean);

  if (/^(full\s+)?(member\s+)?names?$/i.test(names[0] ?? '')) names.shift();
  if (names.length === 0 || names.length > 250) throw new InvalidMemberList('Add 1 to 250 names, one per line.');

  for (const [index, name] of names.entries()) {
    if (name.length > 120 || !/\p{L}/u.test(name) || /[@,;"<>\p{Cc}]/u.test(name)) {
      throw new InvalidMemberList(`Check name ${index + 1}. Use one full name per row with no other columns.`);
    }
  }
  return names;
}

export async function getPublicMemberCount(): Promise<number> {
  const db = getDb();
  try {
    const result = await db.execute({
      sql: `SELECT MAX((${ACTIVE_COUNT}), COALESCE(
        (SELECT CAST(value AS INTEGER) FROM site_content WHERE key = ?), 0
      )) AS count`,
      args: [INITIAL_COUNT_KEY],
    });
    return Number(result.rows[0].count);
  } catch (error) {
    if (!(error instanceof Error) || !/no such table:\s*site_content/i.test(error.message)) throw error;
    const result = await db.execute(`SELECT (${ACTIVE_COUNT}) AS count`);
    return Number(result.rows[0].count);
  }
}

export async function importMemberNames(list: string, actor: string) {
  const names = parseMemberNames(list);
  return withTransaction(async (tx) => {
    const existing = await tx.execute('SELECT first_name, last_name FROM members');
    const knownNames = new Set(existing.rows.map((row) => memberNameKey(`${row.first_name} ${row.last_name}`)));
    const newNames: Array<[string, string]> = [];
    for (const name of names) {
      const key = memberNameKey(name);
      if (knownNames.has(key)) continue;
      knownNames.add(key);
      const [firstName, ...lastName] = name.split(' ');
      newNames.push([firstName, lastName.join(' ')]);
    }

    const added = newNames.length;
    if (added) {
      await tx.execute({
        sql: `INSERT INTO members (first_name, last_name, email, is_active, join_date)
          VALUES ${newNames.map(() => "(?, ?, '', 1, NULL)").join(', ')}`,
        args: newNames.flat(),
      });
      await tx.execute({
        sql: 'INSERT INTO activities (type, title, user, timestamp) VALUES (?, ?, ?, unixepoch())',
        args: ['member', `Imported ${added} member names`, actor],
      });
    }

    await tx.execute({
      sql: `UPDATE site_content SET value = '0', updated_at = unixepoch()
        WHERE key = ? AND CAST(value AS INTEGER) > 0 AND (${ACTIVE_COUNT}) >= CAST(value AS INTEGER)`,
      args: [INITIAL_COUNT_KEY],
    });

    return { added, skipped: names.length - added };
  });
}

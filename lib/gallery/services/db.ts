import { createClient, type Client } from '@libsql/client/http';
import { getDb } from '../../db.ts';
export { withTransaction } from '../../db.ts';

export type DbClient = Pick<Client, 'execute'>;

export function getDbClient(): Client {
  return getDb();
}

export function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}

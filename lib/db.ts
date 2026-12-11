import { createClient as createHttpClient, type Client, type Transaction } from '@libsql/client/http';
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

let client: Client | null = null;

function createDbClient(url: string, authToken?: string): Client {
  if (url.startsWith('file:')) {
    // Load the native-capable client only when a local SQLite/libSQL file is
    // explicitly requested (CI, E2E, or desktop development). Keeping this
    // require inside the branch avoids loading native bindings on Termux when
    // the app is using remote Turso over HTTP.
    const { createClient: createLocalClient } = nodeRequire('@libsql/client');
    return createLocalClient({ url }) as Client;
  }

  return createHttpClient({
    url,
    ...(authToken ? { authToken } : {}),
  });
}

export function getDb(): Client {
  if ((getDb as any).__testClient) return (getDb as any).__testClient;
  if (client) return client;

  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url) {
    throw new Error('TURSO_DATABASE_URL is not set');
  }

  client = createDbClient(url, authToken);
  return client;
}

export async function withTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  // A BEGIN sent via db.execute() cannot hold a transaction across HTTP calls.
  const tx = await getDb().transaction('write');
  try {
    const result = await fn(tx);
    await tx.commit();
    return result;
  } catch (error) {
    await tx.rollback().catch(() => {});
    throw error;
  } finally {
    await tx.close();
  }
}

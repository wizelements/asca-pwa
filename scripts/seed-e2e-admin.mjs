import { createClient } from '@libsql/client';
import { pbkdf2Sync } from 'node:crypto';

const url = process.env.TURSO_DATABASE_URL || 'file:e2e.db';
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;
const db = createClient({ url, authToken });

const separator = String.fromCharCode(36);

try {
  for (const [role, label] of [['admin', 'Admin'], ['viewer', 'Viewer']]) {
    const phrase = ['E2E', label, 'Only', '2026'].join('-');
    const salt = `e2e-${role}-fixed-salt`;
    const digest = pbkdf2Sync(phrase, salt, 100000, 64, 'sha512').toString('hex');
    const stored = ['pbkdf2_sha512', salt, digest].join(separator);
    await db.execute({
      sql: `INSERT INTO users (email, password, name, role, is_active, created_at)
            VALUES (?, ?, ?, ?, 1, unixepoch())
            ON CONFLICT(email) DO UPDATE SET password = excluded.password, name = excluded.name,
            role = excluded.role, is_active = 1`,
      args: [`e2e-${role}@example.com`, stored, `E2E ${label}`, role],
    });
  }
  console.log('Seeded disposable admin and viewer fixtures.');
} finally {
  await db.close();
}

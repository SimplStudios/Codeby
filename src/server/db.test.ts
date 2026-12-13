import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { initSchema } from './db';

test('initSchema reconciles empty legacy comments table missing creation_id', async () => {
  const db = createClient({ url: ':memory:' });
  await db.execute(`CREATE TABLE comments (id TEXT PRIMARY KEY, post_id TEXT NOT NULL, text TEXT NOT NULL)`);

  await initSchema(db);

  const info = await db.execute('PRAGMA table_info(comments)');
  const cols = new Set(info.rows.map((r) => String(r.name)));
  assert.ok(cols.has('creation_id'));
  assert.ok(cols.has('user_id'));
  assert.ok(cols.has('body'));
});

test('initSchema reconciles non-empty legacy comments table missing creation_id', async () => {
  const db = createClient({ url: ':memory:' });
  await db.execute(`CREATE TABLE comments (id TEXT PRIMARY KEY, project_id TEXT, body TEXT)`);
  await db.execute({ sql: `INSERT INTO comments (id, project_id, body) VALUES (?, ?, ?)`, args: ['1', '999', 'hello'] });

  await initSchema(db);

  const info = await db.execute('PRAGMA table_info(comments)');
  const cols = new Set(info.rows.map((r) => String(r.name)));
  assert.ok(cols.has('creation_id'));

  const row = await db.execute(`SELECT creation_id FROM comments WHERE id = '1'`);
  assert.equal(String(row.rows[0].creation_id), '999');
});

test('initSchema isolates non-empty incompatible table with foreign NOT NULL column', async () => {
  const db = createClient({ url: ':memory:' });
  await db.execute(`CREATE TABLE comments (id TEXT PRIMARY KEY, legacy_required TEXT NOT NULL)`);
  await db.execute({ sql: `INSERT INTO comments (id, legacy_required) VALUES (?, ?)`, args: ['1', 'old'] });

  await initSchema(db);

  const info = await db.execute('PRAGMA table_info(comments)');
  const cols = new Set(info.rows.map((r) => String(r.name)));
  assert.ok(cols.has('creation_id'));
  assert.ok(!cols.has('legacy_required'));
});

test('initSchema creates creation_collaborators table with expected columns', async () => {
  const db = createClient({ url: ':memory:' });
  await initSchema(db);

  const info = await db.execute('PRAGMA table_info(creation_collaborators)');
  const cols = new Set(info.rows.map((r) => String(r.name)));
  assert.ok(cols.has('creation_id'));
  assert.ok(cols.has('user_id'));
  assert.ok(cols.has('created_at'));
});

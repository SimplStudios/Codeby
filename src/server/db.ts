import fs from 'node:fs';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';

let clientInstance: Client | null = null;
let dbMode: 'turso' | 'local-libsql' = 'local-libsql';

export function getDbMode(): 'turso' | 'local-libsql' {
  return dbMode;
}

export function getDb(): Client {
  if (clientInstance) return clientInstance;

  const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
  const tursoToken = (process.env.TURSO_AUTH_TOKEN || '').trim().replace(/\.+$/, '');

  if (tursoUrl && tursoToken && tursoUrl.startsWith('libsql://')) {
    dbMode = 'turso';
    clientInstance = createClient({
      url: tursoUrl,
      authToken: tursoToken,
    });
  } else {
    dbMode = 'local-libsql';
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const localDbPath = path.join(dataDir, 'codeby.db');
    clientInstance = createClient({
      url: `file:${localDbPath}`,
    });
  }

  return clientInstance;
}

interface TableDef {
  name: string;
  createSql: string;
  columns: Array<{ name: string; alterDef: string }>;
}

async function reconcileTable(db: Client, table: TableDef): Promise<void> {
  await db.execute(table.createSql);

  const infoRes = await db.execute(`PRAGMA table_info(${table.name})`);
  const existingCols = new Set(infoRes.rows.map((r) => String(r.name)));
  const requiredNames = new Set(table.columns.map((c) => c.name));
  const missingCols = table.columns.filter((c) => !existingCols.has(c.name));
  const hasForeignNotNull = infoRes.rows.some(
    (r) => !requiredNames.has(String(r.name)) && Number(r.notnull) === 1 && r.dflt_value === null
  );

  if (missingCols.length === 0 && !hasForeignNotNull) return;

  const countRes = await db.execute(`SELECT COUNT(*) as cnt FROM ${table.name}`);
  const rowCount = Number(countRes.rows[0]?.cnt ?? 0);

  if (rowCount === 0) {
    await db.execute(`DROP TABLE IF EXISTS ${table.name}`);
    await db.execute(table.createSql);
    return;
  }

  if (hasForeignNotNull) {
    const backupName = `${table.name}_legacy_${Date.now()}`;
    await db.execute(`ALTER TABLE ${table.name} RENAME TO ${backupName}`);
    await db.execute(table.createSql);
    return;
  }

  // Non-empty compatible table: safely add any missing columns with defaults
  for (const col of missingCols) {
    await db.execute(`ALTER TABLE ${table.name} ADD COLUMN ${col.name} ${col.alterDef}`);
  }

  // Migrate common legacy column aliases if present
  if (table.name === 'comments' && !existingCols.has('creation_id')) {
    if (existingCols.has('project_id')) {
      await db.execute(`UPDATE comments SET creation_id = project_id WHERE creation_id = ''`);
    } else if (existingCols.has('post_id')) {
      await db.execute(`UPDATE comments SET creation_id = post_id WHERE creation_id = ''`);
    }
  }
}

export async function initSchema(customDb?: Client): Promise<void> {
  const db = customDb || getDb();

  const tables: TableDef[] = [
    {
      name: 'users',
      createSql: `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        username_lower TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        avatar_url TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        is_trusted INTEGER NOT NULL DEFAULT 0,
        email_verified INTEGER NOT NULL DEFAULT 0,
        verification_requested INTEGER NOT NULL DEFAULT 0,
        is_banned INTEGER NOT NULL DEFAULT 0,
        is_flagged INTEGER NOT NULL DEFAULT 0,
        flag_reason TEXT NOT NULL DEFAULT '',
        hide_follower_count INTEGER NOT NULL DEFAULT 0,
        dm_policy TEXT NOT NULL DEFAULT 'everyone',
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'username', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'username_lower', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'email', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'password_hash', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'role', alterDef: "TEXT NOT NULL DEFAULT 'user'" },
        { name: 'avatar_url', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'bio', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'is_trusted', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'email_verified', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'verification_requested', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'is_banned', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'is_flagged', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'flag_reason', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'hide_follower_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'dm_policy', alterDef: "TEXT NOT NULL DEFAULT 'everyone'" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'sessions',
      createSql: `CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'token', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'expires_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'creations',
      createSql: `CREATE TABLE IF NOT EXISTS creations (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        title TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '[]',
        html_code TEXT NOT NULL,
        css_code TEXT NOT NULL DEFAULT '',
        js_code TEXT NOT NULL DEFAULT '',
        is_single_file INTEGER NOT NULL DEFAULT 1,
        line_count INTEGER NOT NULL DEFAULT 0,
        byte_size INTEGER NOT NULL DEFAULT 0,
        minified INTEGER NOT NULL DEFAULT 0,
        visibility TEXT NOT NULL DEFAULT 'public',
        invite_code TEXT NOT NULL DEFAULT '',
        custom_page_enabled INTEGER NOT NULL DEFAULT 0,
        allow_download INTEGER NOT NULL DEFAULT 1,
        copyright_credit INTEGER NOT NULL DEFAULT 0,
        license TEXT NOT NULL DEFAULT 'cc_by',
        remixed_from_id TEXT,
        remixed_credit_text TEXT NOT NULL DEFAULT '',
        is_featured INTEGER NOT NULL DEFAULT 0,
        is_pinned INTEGER NOT NULL DEFAULT 0,
        thumbnail_url TEXT NOT NULL DEFAULT '',
        views_count INTEGER NOT NULL DEFAULT 0,
        likes_count INTEGER NOT NULL DEFAULT 0,
        rating_sum INTEGER NOT NULL DEFAULT 0,
        rating_count INTEGER NOT NULL DEFAULT 0,
        comments_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'author_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'title', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'slug', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'description', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'tags', alterDef: "TEXT NOT NULL DEFAULT '[]'" },
        { name: 'html_code', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'css_code', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'js_code', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'is_single_file', alterDef: 'INTEGER NOT NULL DEFAULT 1' },
        { name: 'line_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'byte_size', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'minified', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'visibility', alterDef: "TEXT NOT NULL DEFAULT 'public'" },
        { name: 'invite_code', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'custom_page_enabled', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'allow_download', alterDef: 'INTEGER NOT NULL DEFAULT 1' },
        { name: 'copyright_credit', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'license', alterDef: "TEXT NOT NULL DEFAULT 'cc_by'" },
        { name: 'remixed_from_id', alterDef: 'TEXT' },
        { name: 'remixed_credit_text', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'is_featured', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'is_pinned', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'thumbnail_url', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'views_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'likes_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'rating_sum', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'rating_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'comments_count', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'updated_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'creation_likes',
      createSql: `CREATE TABLE IF NOT EXISTS creation_likes (
        creation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (creation_id, user_id)
      )`,
      columns: [
        { name: 'creation_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'creation_ratings',
      createSql: `CREATE TABLE IF NOT EXISTS creation_ratings (
        creation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        rating INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (creation_id, user_id)
      )`,
      columns: [
        { name: 'creation_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'rating', alterDef: 'INTEGER NOT NULL DEFAULT 5' },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'creation_saves',
      createSql: `CREATE TABLE IF NOT EXISTS creation_saves (
        creation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (creation_id, user_id)
      )`,
      columns: [
        { name: 'creation_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'creation_collaborators',
      createSql: `CREATE TABLE IF NOT EXISTS creation_collaborators (
        creation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (creation_id, user_id)
      )`,
      columns: [
        { name: 'creation_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'comments',
      createSql: `CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        creation_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'creation_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'body', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'follows',
      createSql: `CREATE TABLE IF NOT EXISTS follows (
        follower_id TEXT NOT NULL,
        following_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (follower_id, following_id)
      )`,
      columns: [
        { name: 'follower_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'following_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'blocks',
      createSql: `CREATE TABLE IF NOT EXISTS blocks (
        blocker_id TEXT NOT NULL,
        blocked_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (blocker_id, blocked_id)
      )`,
      columns: [
        { name: 'blocker_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'blocked_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'dm_requests',
      createSql: `CREATE TABLE IF NOT EXISTS dm_requests (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'sender_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'recipient_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'status', alterDef: "TEXT NOT NULL DEFAULT 'pending'" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'updated_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'messages',
      createSql: `CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        recipient_id TEXT NOT NULL,
        body TEXT NOT NULL,
        is_html INTEGER NOT NULL DEFAULT 0,
        message_format TEXT NOT NULL DEFAULT 'text',
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'sender_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'recipient_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'body', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'is_html', alterDef: 'INTEGER NOT NULL DEFAULT 0' },
        { name: 'message_format', alterDef: "TEXT NOT NULL DEFAULT 'text'" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'reports',
      createSql: `CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        reporter_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'reporter_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'target_type', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'target_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'reason', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'status', alterDef: "TEXT NOT NULL DEFAULT 'open'" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
    {
      name: 'security_flags',
      createSql: `CREATE TABLE IF NOT EXISTS security_flags (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        project_title TEXT NOT NULL,
        reasons TEXT NOT NULL,
        snippet TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      )`,
      columns: [
        { name: 'id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'user_id', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'project_title', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'reasons', alterDef: "TEXT NOT NULL DEFAULT '[]'" },
        { name: 'snippet', alterDef: "TEXT NOT NULL DEFAULT ''" },
        { name: 'status', alterDef: "TEXT NOT NULL DEFAULT 'open'" },
        { name: 'created_at', alterDef: "TEXT NOT NULL DEFAULT ''" },
      ],
    },
  ];

  for (const table of tables) {
    await reconcileTable(db, table);
  }

  const indexes = [
    `CREATE INDEX IF NOT EXISTS idx_creations_author ON creations(author_id)`,
    `CREATE INDEX IF NOT EXISTS idx_creations_visibility ON creations(visibility, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_comments_creation ON comments(creation_id, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_collaborators_user ON creation_collaborators(user_id)`,
  ];

  for (const idxSql of indexes) {
    try {
      await db.execute(idxSql);
    } catch (err) {
      console.warn('Index creation skipped:', (err as Error).message);
    }
  }
}

import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getDb, initSchema } from './src/server/db';
import { appCache } from './src/server/cache';
import { hashPassword, seedInitialData, verifyPassword } from './src/server/seedData';
import {
  COMMENT_COOLDOWN_MS,
  COPYRIGHT_LICENSES,
  MAX_UPLOADS_PER_ACCOUNT,
  TRUSTED_POSITIVE_CREATIONS_REQUIRED,
  generateRandomId,
  isDefaultStarterTemplate,
  isTrustedEligible,
  minifyCodeBundle,
  scanForMalware,
  slugifyProjectName,
  validatePasswordStrength,
  validateSubmission,
  countLines,
} from './src/shared/codeValidator';

interface AuthedUser {
  id: string;
  username: string;
  email: string;
  role: 'user' | 'admin';
  avatarUrl: string;
  bio: string;
  isTrusted: boolean;
  emailVerified: boolean;
  verificationRequested: boolean;
  isBanned: boolean;
  isFlagged: boolean;
  hideFollowerCount: boolean;
  dmPolicy: 'open' | 'everyone' | 'followers' | 'friends' | 'disabled';
}

interface AuthedRequest extends Request {
  user?: AuthedUser | null;
  sessionToken?: string | null;
}

const COOKIE_NAME = 'fj_session';
const viewBuffer = new Map<string, number>();

async function flushViewBuffer(): Promise<void> {
  if (viewBuffer.size === 0) return;
  const entries = Array.from(viewBuffer.entries());
  viewBuffer.clear();
  const db = getDb();
  for (const [id, delta] of entries) {
    try {
      await db.execute({
        sql: 'UPDATE creations SET views_count = views_count + ? WHERE id = ?',
        args: [delta, id],
      });
    } catch {
      // ignore transient flush error
    }
  }
}

setInterval(() => {
  void flushViewBuffer();
}, 15_000);

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    out[key] = val;
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=2592000`
    );
  } else {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`
    );
  }
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  if (isHttps) {
    res.setHeader(
      'Set-Cookie',
      `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`
    );
  } else {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }
}

function mapUserRow(row: Record<string, unknown>): AuthedUser {
  return {
    id: String(row.id),
    username: String(row.username),
    email: String(row.email),
    role: row.role === 'admin' ? 'admin' : 'user',
    avatarUrl: String(row.avatar_url || ''),
    bio: String(row.bio || ''),
    isTrusted: Number(row.is_trusted) === 1,
    emailVerified: Number(row.email_verified) === 1,
    verificationRequested: Number(row.verification_requested) === 1,
    isBanned: Number(row.is_banned) === 1,
    isFlagged: Number(row.is_flagged) === 1,
    hideFollowerCount: Number(row.hide_follower_count) === 1,
    dmPolicy: (row.dm_policy as AuthedUser['dmPolicy']) || 'everyone',
  };
}

async function generateUniqueId(table: 'users' | 'creations' | 'comments' | 'messages' | 'dm_requests' | 'reports' | 'security_flags'): Promise<string> {
  const db = getDb();
  for (let i = 0; i < 12; i++) {
    const candidate = generateRandomId(100_000, 999_999_999);
    const res = await db.execute({
      sql: `SELECT 1 FROM ${table} WHERE id = ? LIMIT 1`,
      args: [candidate],
    });
    if (res.rows.length === 0) return candidate;
  }
  return `${generateRandomId(100_000, 999_999)}${Math.floor(100 + Math.random() * 899)}`;
}

async function recomputeTrustedStatus(userId: string): Promise<{ positiveCount: number; isTrusted: boolean }> {
  const db = getDb();
  const userRes = await db.execute({
    sql: 'SELECT email_verified, role FROM users WHERE id = ?',
    args: [userId],
  });
  if (userRes.rows.length === 0) return { positiveCount: 0, isTrusted: false };
  const emailVerified = Number(userRes.rows[0].email_verified) === 1;
  const role = String(userRes.rows[0].role);

  const countRes = await db.execute({
    sql: `SELECT COUNT(*) as cnt FROM creations c
          WHERE c.author_id = ? AND c.visibility = 'public'
          AND (
            (
              (SELECT COUNT(*) FROM creation_ratings r WHERE r.creation_id = c.id AND r.user_id != c.author_id) > 0
              AND (SELECT AVG(CAST(r.rating AS REAL)) FROM creation_ratings r WHERE r.creation_id = c.id AND r.user_id != c.author_id) >= 3.5
            )
            OR EXISTS (SELECT 1 FROM creation_likes l WHERE l.creation_id = c.id AND l.user_id != c.author_id)
          )`,
    args: [userId],
  });
  const positiveCount = Number(countRes.rows[0]?.cnt ?? 0);
  const trusted = role === 'admin' || isTrustedEligible(emailVerified, positiveCount);

  await db.execute({
    sql: 'UPDATE users SET is_trusted = ? WHERE id = ?',
    args: [trusted ? 1 : 0, userId],
  });
  return { positiveCount, isTrusted: trusted };
}

async function attachAuth(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const cookies = parseCookies(req.headers.cookie);
    let token: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (cookies[COOKIE_NAME]) {
      token = cookies[COOKIE_NAME];
    }

    if (!token) {
      req.user = null;
      req.sessionToken = null;
      return next();
    }

    const db = getDb();
    const res = await db.execute({
      sql: `SELECT u.* FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ? AND s.expires_at > ? LIMIT 1`,
      args: [token, new Date().toISOString()],
    });

    if (res.rows.length === 0) {
      req.user = null;
      req.sessionToken = null;
      return next();
    }

    const user = mapUserRow(res.rows[0] as unknown as Record<string, unknown>);
    if (user.isBanned) {
      req.user = null;
      req.sessionToken = null;
      return next();
    }

    req.user = user;
    req.sessionToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Please sign in to perform this action.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required.' });
    return;
  }
  next();
}

async function createSession(req: Request, res: Response, userId: string): Promise<string> {
  const db = getDb();
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await db.execute({
    sql: 'INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)',
    args: [token, userId, expires.toISOString(), now.toISOString()],
  });
  setSessionCookie(req, res, token);
  return token;
}

interface CollaboratorRecord {
  id: string;
  username: string;
  avatarUrl: string;
  isTrusted: boolean;
}

async function fetchCollaboratorsMap(creationIds: string[]): Promise<Map<string, CollaboratorRecord[]>> {
  const map = new Map<string, CollaboratorRecord[]>();
  if (creationIds.length === 0) return map;
  const db = getDb();
  const placeholders = creationIds.map(() => '?').join(',');
  const res = await db.execute({
    sql: `SELECT cc.creation_id, u.id, u.username, u.avatar_url, u.is_trusted
          FROM creation_collaborators cc
          JOIN users u ON u.id = cc.user_id
          WHERE cc.creation_id IN (${placeholders}) AND u.is_banned = 0
          ORDER BY u.username_lower ASC`,
    args: creationIds,
  });
  for (const r of res.rows) {
    const cid = String(r.creation_id);
    const list = map.get(cid) || [];
    list.push({
      id: String(r.id),
      username: String(r.username),
      avatarUrl: String(r.avatar_url || ''),
      isTrusted: Number(r.is_trusted) === 1,
    });
    map.set(cid, list);
  }
  return map;
}

async function resolveCollaboratorHandles(
  authorId: string,
  handlesInput: unknown
): Promise<{ collaborators: CollaboratorRecord[]; error?: string }> {
  if (!Array.isArray(handlesInput)) return { collaborators: [] };
  const cleaned = Array.from(
    new Set(
      handlesInput
        .map((h) => String(h || '').trim().replace(/^@+/, '').toLowerCase())
        .filter(Boolean)
    )
  ).slice(0, 10);

  if (cleaned.length === 0) return { collaborators: [] };

  const db = getDb();
  const collaborators: CollaboratorRecord[] = [];
  for (const handleLower of cleaned) {
    const uRes = await db.execute({
      sql: 'SELECT id, username, avatar_url, is_trusted FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1',
      args: [handleLower],
    });
    if (uRes.rows.length === 0) {
      return { collaborators: [], error: `Collaborator @${handleLower} was not found.` };
    }
    const row = uRes.rows[0];
    const uid = String(row.id);
    if (uid === authorId) continue;
    collaborators.push({
      id: uid,
      username: String(row.username),
      avatarUrl: String(row.avatar_url || ''),
      isTrusted: Number(row.is_trusted) === 1,
    });
  }
  return { collaborators };
}

function mapCreationSummary(
  row: Record<string, unknown>,
  viewerLikes?: Set<string>,
  viewerSaves?: Set<string>,
  collaboratorsMap?: Map<string, CollaboratorRecord[]>
) {
  const id = String(row.id);
  const bufferedViews = viewBuffer.get(id) || 0;
  const ratingCount = Number(row.rating_count || 0);
  const ratingSum = Number(row.rating_sum || 0);
  const avgRating = ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(1)) : 0;
  let parsedTags: string[] = [];
  try {
    parsedTags = JSON.parse(String(row.tags || '[]'));
  } catch {
    parsedTags = [];
  }
  return {
    id,
    authorId: String(row.author_id),
    authorUsername: String(row.author_username || 'unknown'),
    authorAvatarUrl: String(row.author_avatar_url || ''),
    authorTrusted: Number(row.author_trusted || 0) === 1,
    collaborators: collaboratorsMap ? collaboratorsMap.get(id) || [] : [],
    title: String(row.title),
    slug: String(row.slug),
    description: String(row.description),
    tags: parsedTags,
    htmlCode: String(row.html_code || ''),
    cssCode: String(row.css_code || ''),
    jsCode: String(row.js_code || ''),
    isSingleFile: Number(row.is_single_file) === 1,
    lineCount: Number(row.line_count || 0),
    byteSize: Number(row.byte_size || 0),
    minified: Number(row.minified) === 1,
    visibility: String(row.visibility) as 'public' | 'private' | 'invite',
    inviteCode: row.include_invite ? String(row.invite_code || '') : undefined,
    hasInviteCode: Boolean(row.invite_code),
    customPageEnabled: Number(row.custom_page_enabled) === 1,
    allowDownload: Number(row.allow_download) === 1,
    copyrightCredit: Number(row.copyright_credit) === 1,
    license: String(row.license || (Number(row.copyright_credit) === 1 ? 'all_rights_credit' : 'cc_by')),
    remixedFromId: row.remixed_from_id ? String(row.remixed_from_id) : null,
    remixedCreditText: String(row.remixed_credit_text || ''),
    isFeatured: Number(row.is_featured) === 1,
    isPinned: Number(row.is_pinned) === 1,
    thumbnailUrl: String(row.thumbnail_url || ''),
    viewsCount: Number(row.views_count || 0) + bufferedViews,
    likesCount: Number(row.likes_count || 0),
    avgRating,
    ratingCount,
    commentsCount: Number(row.comments_count || 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    likedByViewer: viewerLikes ? viewerLikes.has(id) : false,
    savedByViewer: viewerSaves ? viewerSaves.has(id) : false,
  };
}

async function startServer(): Promise<void> {
  await initSchema();
  await seedInitialData();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));
  app.use((req, res, next) => {
    const cleanPath = req.path.toLowerCase();
    if (cleanPath === '/worker.js' || cleanPath === '/workers.js' || cleanPath === '/server.ts') {
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    next();
  });
  app.use(attachAuth);

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Auth status
  app.get('/api/auth/me', async (req: AuthedRequest, res) => {
    let positiveCreations = 0;
    if (req.user) {
      const stats = await recomputeTrustedStatus(req.user.id);
      positiveCreations = stats.positiveCount;
      req.user.isTrusted = stats.isTrusted;
    }

    res.json({
      user: req.user || null,
      positiveCreations,
      trustedRequiredCreations: TRUSTED_POSITIVE_CREATIONS_REQUIRED,
    });
  });

  app.get('/api/check-availability', async (req, res) => {
    const db = getDb();
    const username = String(req.query.username || '').trim();
    const title = String(req.query.title || '').trim();
    const excludeProjectId = String(req.query.excludeProjectId || '').trim();
    const excludeUserId = String(req.query.excludeUserId || '').trim();

    let usernameAvailable = true;
    let projectTitleAvailable = true;

    if (username) {
      const uRes = await db.execute({
        sql: 'SELECT id FROM users WHERE username_lower = ? LIMIT 1',
        args: [username.toLowerCase()],
      });
      if (uRes.rows.length > 0 && String(uRes.rows[0].id) !== excludeUserId) {
        usernameAvailable = false;
      }
    }

    if (title) {
      const slug = slugifyProjectName(title);
      const pRes = await db.execute({
        sql: 'SELECT id FROM creations WHERE slug = ? LIMIT 1',
        args: [slug],
      });
      if (pRes.rows.length > 0 && String(pRes.rows[0].id) !== excludeProjectId) {
        projectTitleAvailable = false;
      }
    }

    res.json({ usernameAvailable, projectTitleAvailable });
  });

  app.post('/api/auth/register', async (req, res) => {
    const db = getDb();
    const username = String(req.body.username || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, _, -).' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    const pwCheck = validatePasswordStrength(password);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.message });
      return;
    }

    const dupUser = await db.execute({
      sql: 'SELECT id FROM users WHERE username_lower = ? OR email = ? LIMIT 1',
      args: [username.toLowerCase(), email],
    });
    if (dupUser.rows.length > 0) {
      res.status(409).json({ error: 'That username or email is already taken.' });
      return;
    }

    const id = await generateUniqueId('users');
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    await db.execute({
      sql: `INSERT INTO users (id, username, username_lower, email, password_hash, role, avatar_url, bio, is_trusted, email_verified, verification_requested, is_banned, is_flagged, hide_follower_count, dm_policy, created_at)
            VALUES (?, ?, ?, ?, ?, 'user', '', '', 0, 0, 0, 0, 0, 0, 'everyone', ?)`,
      args: [id, username, username.toLowerCase(), email, passwordHash, now],
    });

    const token = await createSession(req, res, id);
    const created = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [id] });
    res.status(201).json({
      user: mapUserRow(created.rows[0] as unknown as Record<string, unknown>),
      sessionToken: token,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const db = getDb();
    const identifier = String(req.body.identifier || '').trim().toLowerCase();
    const password = String(req.body.password || '');

    if (!identifier || !password) {
      res.status(400).json({ error: 'Email/username and password are required.' });
      return;
    }

    const userRes = await db.execute({
      sql: 'SELECT * FROM users WHERE email = ? OR username_lower = ? LIMIT 1',
      args: [identifier, identifier],
    });

    if (userRes.rows.length === 0) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const row = userRes.rows[0] as unknown as Record<string, unknown>;
    if (Number(row.is_banned) === 1) {
      res.status(403).json({ error: 'This account has been suspended by moderation.' });
      return;
    }

    const isAdminAccount = String(row.email) === 'simplstudios@protonmail.com';
    const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
    let valid = false;

    if (isAdminAccount && envAdminPass) {
      valid = password === envAdminPass;
    } else {
      const storedHash = String(row.password_hash || '');
      if (isAdminAccount && !storedHash) {
        const pwCheck = validatePasswordStrength(password);
        if (!pwCheck.valid) {
          res.status(400).json({ error: pwCheck.message });
          return;
        }
        const claimedHash = hashPassword(password);
        await db.execute({
          sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
          args: [claimedHash, String(row.id)],
        });
        valid = true;
      } else {
        valid = verifyPassword(password, storedHash);
      }
    }

    if (!valid) {
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const userId = String(row.id);
    const token = await createSession(req, res, userId);
    res.json({
      user: mapUserRow(row),
      sessionToken: token,
    });
  });

  app.post('/api/auth/logout', async (req: AuthedRequest, res) => {
    if (req.sessionToken) {
      const db = getDb();
      await db.execute({ sql: 'DELETE FROM sessions WHERE token = ?', args: [req.sessionToken] });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Account settings
  app.patch('/api/account', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const userId = req.user!.id;
    const username = req.body.username !== undefined ? String(req.body.username).trim() : req.user!.username;
    const bio = req.body.bio !== undefined ? String(req.body.bio).slice(0, 300) : req.user!.bio;
    const avatarUrl = req.body.avatarUrl !== undefined ? String(req.body.avatarUrl).slice(0, 300_000) : req.user!.avatarUrl;
    const hideFollowerCount = req.body.hideFollowerCount !== undefined ? (req.body.hideFollowerCount ? 1 : 0) : (req.user!.hideFollowerCount ? 1 : 0);
    const dmPolicy = ['open', 'everyone', 'followers', 'friends', 'disabled'].includes(String(req.body.dmPolicy))
      ? String(req.body.dmPolicy)
      : req.user!.dmPolicy;

    if (!/^[a-zA-Z0-9_-]{3,24}$/.test(username)) {
      res.status(400).json({ error: 'Username must be 3-24 characters (letters, numbers, _, -).' });
      return;
    }

    const isSafeAvatar =
      !avatarUrl ||
      avatarUrl.startsWith('/') ||
      avatarUrl.startsWith('https://') ||
      /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(avatarUrl);
    if (!isSafeAvatar) {
      res.status(400).json({ error: 'Please upload a valid PNG, JPEG, WebP, or GIF image.' });
      return;
    }

    const dup = await db.execute({
      sql: 'SELECT id FROM users WHERE username_lower = ? AND id != ? LIMIT 1',
      args: [username.toLowerCase(), userId],
    });
    if (dup.rows.length > 0) {
      res.status(409).json({ error: 'That username is already taken.' });
      return;
    }

    await db.execute({
      sql: `UPDATE users SET username = ?, username_lower = ?, bio = ?, avatar_url = ?, hide_follower_count = ?, dm_policy = ? WHERE id = ?`,
      args: [username, username.toLowerCase(), bio, avatarUrl, hideFollowerCount, dmPolicy, userId],
    });

    appCache.invalidatePrefix('feed:');
    appCache.invalidatePrefix('profile:');
    const updated = await db.execute({ sql: 'SELECT * FROM users WHERE id = ?', args: [userId] });
    res.json({ user: mapUserRow(updated.rows[0] as unknown as Record<string, unknown>) });
  });

  app.post('/api/account/password', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const currentPassword = String(req.body.currentPassword || '');
    const newPassword = String(req.body.newPassword || '');
    const pwCheck = validatePasswordStrength(newPassword);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.message });
      return;
    }

    const userRes = await db.execute({ sql: 'SELECT password_hash FROM users WHERE id = ?', args: [req.user!.id] });
    const storedHash = String(userRes.rows[0]?.password_hash || '');
    if (storedHash && !verifyPassword(currentPassword, storedHash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    await db.execute({
      sql: 'UPDATE users SET password_hash = ? WHERE id = ?',
      args: [hashPassword(newPassword), req.user!.id],
    });
    res.json({ ok: true });
  });

  app.post('/api/account/request-verification', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    await db.execute({
      sql: 'UPDATE users SET verification_requested = 1 WHERE id = ?',
      args: [req.user!.id],
    });
    res.json({
      ok: true,
      message: `Verification request logged. Send an email from ${req.user!.email} to simplstudios@protonmail.com to complete email confirmation.`,
    });
  });

  app.delete('/api/account', requireAuth, async (req: AuthedRequest, res) => {
    if (req.user!.role === 'admin') {
      res.status(403).json({ error: 'Primary admin account cannot be deleted.' });
      return;
    }
    const db = getDb();
    const uid = req.user!.id;
    await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_likes WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_ratings WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM creation_saves WHERE user_id = ?', args: [uid] });
    await db.execute({
      sql: 'DELETE FROM creation_collaborators WHERE user_id = ? OR creation_id IN (SELECT id FROM creations WHERE author_id = ?)',
      args: [uid, uid],
    });
    await db.execute({ sql: 'DELETE FROM follows WHERE follower_id = ? OR following_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM comments WHERE user_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM dm_requests WHERE sender_id = ? OR recipient_id = ?', args: [uid, uid] });
    await db.execute({ sql: 'DELETE FROM creations WHERE author_id = ?', args: [uid] });
    await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [uid] });
    appCache.clear();
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Creations Feed (Home, Trending, Saved, Library)
  app.get('/api/creations', async (req: AuthedRequest, res) => {
    const db = getDb();
    const view = String(req.query.view || 'home');
    const q = String(req.query.q || '').trim().toLowerCase();
    const tag = String(req.query.tag || '').trim().toLowerCase();
    const inviteCode = String(req.query.inviteCode || '').trim();
    const userId = req.user?.id || null;

    // Cache public feeds when unauthenticated or generic query
    const cacheKey = `feed:${view}:${q}:${tag}:${userId || 'anon'}:${inviteCode}`;
    if (view !== 'saved' && view !== 'library' && !q && !tag && !inviteCode) {
      const cached = appCache.get<unknown[]>(cacheKey);
      if (cached) {
        res.setHeader('X-Cache', 'HIT');
        res.json({ items: cached });
        return;
      }
    }

    let sql = `
      SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
      FROM creations c
      JOIN users u ON u.id = c.author_id
      WHERE u.is_banned = 0
    `;
    const args: (string | number)[] = [];

    if (view === 'saved') {
      if (!userId) {
        res.json({ items: [] });
        return;
      }
      sql += ` AND c.id IN (SELECT creation_id FROM creation_saves WHERE user_id = ?)`;
      args.push(userId);
    } else if (view === 'library') {
      if (inviteCode) {
        sql += ` AND c.visibility = 'invite' AND c.invite_code = ?`;
        args.push(inviteCode);
      } else if (userId) {
        sql += ` AND (c.author_id = ? OR c.id IN (SELECT creation_id FROM creation_collaborators WHERE user_id = ?) OR (c.visibility = 'public' AND c.id IN (SELECT creation_id FROM creation_saves WHERE user_id = ?)))`;
        args.push(userId, userId, userId);
      } else {
        res.json({ items: [] });
        return;
      }
    } else if (view === 'featured') {
      sql += ` AND c.visibility = 'public' AND c.is_featured = 1`;
    } else {
      sql += ` AND c.visibility = 'public'`;
    }

    if (userId) {
      sql += ` AND c.author_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)`;
      args.push(userId);
    }

    if (q) {
      sql += ` AND (LOWER(c.title) LIKE ? OR LOWER(c.description) LIKE ? OR LOWER(c.tags) LIKE ? OR LOWER(u.username) LIKE ?)`;
      const like = `%${q}%`;
      args.push(like, like, like, like);
    }

    if (tag) {
      sql += ` AND LOWER(c.tags) LIKE ?`;
      args.push(`%${tag}%`);
    }

    if (view === 'trending') {
      sql += ` ORDER BY (c.views_count + c.likes_count * 8 + c.comments_count * 10 + c.rating_sum * 5) DESC, c.created_at DESC LIMIT 60`;
    } else if (view === 'home') {
      sql += ` ORDER BY c.is_featured DESC, c.created_at DESC LIMIT 60`;
    } else {
      sql += ` ORDER BY c.updated_at DESC LIMIT 80`;
    }

    const result = await db.execute({ sql, args });
    const creationIds = result.rows.map((r) => String(r.id));
    const collaboratorsMap = await fetchCollaboratorsMap(creationIds);

    const viewerLikes = new Set<string>();
    const viewerSaves = new Set<string>();
    if (userId) {
      const [likesRes, savesRes] = await Promise.all([
        db.execute({ sql: 'SELECT creation_id FROM creation_likes WHERE user_id = ?', args: [userId] }),
        db.execute({ sql: 'SELECT creation_id FROM creation_saves WHERE user_id = ?', args: [userId] }),
      ]);
      for (const r of likesRes.rows) viewerLikes.add(String(r.creation_id));
      for (const r of savesRes.rows) viewerSaves.add(String(r.creation_id));
    }

    const items = result.rows.map((r) => {
      const rowObj = r as unknown as Record<string, unknown>;
      const cid = String(rowObj.id);
      const isOwner = Boolean(userId && String(rowObj.author_id) === userId);
      const isCollab = Boolean(userId && (collaboratorsMap.get(cid) || []).some((c) => c.id === userId));
      return mapCreationSummary({ ...rowObj, include_invite: isOwner || isCollab }, viewerLikes, viewerSaves, collaboratorsMap);
    });

    if (view !== 'saved' && view !== 'library' && !q && !tag && !inviteCode) {
      appCache.set(cacheKey, items, 15_000);
    }
    res.setHeader('X-Cache', 'MISS');
    res.json({ items });
  });

  // Lookup creation by ID or custom page path (/slug-username&id)
  app.get('/api/creations/lookup', async (req: AuthedRequest, res) => {
    const db = getDb();
    const customPath = String(req.query.path || '').replace(/^\/+/, '').trim();
    const inviteCode = String(req.query.inviteCode || '').trim();
    const match = customPath.match(/^([a-z0-9]+)-([a-z0-9_-]+)&([0-9]+)$/i);
    if (!match) {
      res.status(404).json({ error: 'Custom page URL not found.' });
      return;
    }
    const [, slug, username, id] = match;
    const rowRes = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c
            JOIN users u ON u.id = c.author_id
            WHERE c.id = ? AND LOWER(c.slug) = ? AND u.username_lower = ? AND c.custom_page_enabled = 1 LIMIT 1`,
      args: [id, slug.toLowerCase(), username.toLowerCase()],
    });
    if (rowRes.rows.length === 0) {
      res.status(404).json({ error: 'Project page not found or custom page disabled.' });
      return;
    }
    const row = rowRes.rows[0] as unknown as Record<string, unknown>;
    const collaboratorsMap = await fetchCollaboratorsMap([id]);
    const isOwner = Boolean(req.user && req.user.id === String(row.author_id));
    const isCollab = Boolean(req.user && (collaboratorsMap.get(id) || []).some((c) => c.id === req.user!.id));
    if (row.visibility === 'private' && !isOwner && !isCollab && req.user?.role !== 'admin') {
      res.status(403).json({ error: 'This creation is private.', visibility: 'private' });
      return;
    }
    if (row.visibility === 'invite' && !isOwner && !isCollab && req.user?.role !== 'admin' && inviteCode !== String(row.invite_code)) {
      res.status(403).json({ error: 'Private invite code required.', visibility: 'invite', requiresInviteCode: true, id: String(row.id) });
      return;
    }
    viewBuffer.set(id, (viewBuffer.get(id) || 0) + 1);
    res.json({ item: mapCreationSummary({ ...row, include_invite: isOwner || isCollab }, undefined, undefined, collaboratorsMap) });
  });

  app.get('/api/creations/:id', async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const inviteCode = String(req.query.inviteCode || '').trim();
    const rowRes = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c
            JOIN users u ON u.id = c.author_id
            WHERE c.id = ? LIMIT 1`,
      args: [id],
    });
    if (rowRes.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    const row = rowRes.rows[0] as unknown as Record<string, unknown>;
    const collaboratorsMap = await fetchCollaboratorsMap([id]);
    const isOwner = Boolean(req.user && req.user.id === String(row.author_id));
    const isCollab = Boolean(req.user && (collaboratorsMap.get(id) || []).some((c) => c.id === req.user!.id));
    if (row.visibility === 'private' && !isOwner && !isCollab && req.user?.role !== 'admin') {
      res.status(403).json({ error: 'This creation is private.', visibility: 'private' });
      return;
    }
    if (row.visibility === 'invite' && !isOwner && !isCollab && req.user?.role !== 'admin' && inviteCode !== String(row.invite_code)) {
      res.status(403).json({ error: 'Invite code required to view this creation.', visibility: 'invite', requiresInviteCode: true });
      return;
    }

    viewBuffer.set(id, (viewBuffer.get(id) || 0) + 1);

    const viewerLikes = new Set<string>();
    const viewerSaves = new Set<string>();
    let userRating = 0;
    if (req.user) {
      const [likeR, saveR, rateR] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM creation_likes WHERE creation_id = ? AND user_id = ?', args: [id, req.user.id] }),
        db.execute({ sql: 'SELECT 1 FROM creation_saves WHERE creation_id = ? AND user_id = ?', args: [id, req.user.id] }),
        db.execute({ sql: 'SELECT rating FROM creation_ratings WHERE creation_id = ? AND user_id = ?', args: [id, req.user.id] }),
      ]);
      if (likeR.rows.length > 0) viewerLikes.add(id);
      if (saveR.rows.length > 0) viewerSaves.add(id);
      if (rateR.rows.length > 0) userRating = Number(rateR.rows[0].rating);
    }

    res.json({
      item: mapCreationSummary({ ...row, include_invite: isOwner || isCollab }, viewerLikes, viewerSaves, collaboratorsMap),
      userRating,
    });
  });

  // Create / Upload HTML creation
  app.post('/api/creations', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const user = req.user!;

    // Enforce 100 uploads per account
    const uploadCountRes = await db.execute({
      sql: 'SELECT COUNT(*) as cnt FROM creations WHERE author_id = ?',
      args: [user.id],
    });
    const uploadCount = Number(uploadCountRes.rows[0]?.cnt ?? 0);
    if (uploadCount >= MAX_UPLOADS_PER_ACCOUNT) {
      res.status(400).json({ error: `Account upload limit reached (${MAX_UPLOADS_PER_ACCOUNT} creations max).` });
      return;
    }

    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const tagsInput = Array.isArray(req.body.tags) ? req.body.tags : [];
    const tags = tagsInput.map((t: unknown) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8);
    let htmlCode = String(req.body.htmlCode || '');
    let cssCode = String(req.body.cssCode || '');
    let jsCode = String(req.body.jsCode || '');
    const isSingleFile = req.body.isSingleFile ? 1 : 0;
    const applyMinify = Boolean(req.body.minify);
    const visibility = ['public', 'private', 'invite'].includes(String(req.body.visibility))
      ? String(req.body.visibility)
      : 'public';
    const inviteCode = visibility === 'invite'
      ? (String(req.body.inviteCode || '').trim() || generateRandomId(100000, 999999))
      : '';
    const customPageEnabled = req.body.customPageEnabled ? 1 : 0;
    const requestedAllowDownload = req.body.allowDownload !== false;
    const validLicenses = new Set(COPYRIGHT_LICENSES.map((l) => l.id));
    const license = validLicenses.has(req.body.license) ? String(req.body.license) : (req.body.copyrightCredit ? 'all_rights_credit' : 'cc_by');
    const licenseInfo = COPYRIGHT_LICENSES.find((l) => l.id === license);
    const copyrightCredit = licenseInfo?.requiresCredit || req.body.copyrightCredit ? 1 : 0;
    const remixedFromId = req.body.remixedFromId ? String(req.body.remixedFromId) : null;

    if (title.length < 2 || title.length > 80) {
      res.status(400).json({ error: 'Title must be between 2 and 80 characters.' });
      return;
    }
    if (description.length < 4 || description.length > 1200) {
      res.status(400).json({ error: 'Detailed description must be between 4 and 1200 characters.' });
      return;
    }

    if (isDefaultStarterTemplate(htmlCode, cssCode, jsCode)) {
      res.status(400).json({
        error: 'Cannot publish the unmodified starter template. Edit the code or upload your own HTML/ZIP files first.',
      });
      return;
    }

    // Check duplicate project name
    const slug = slugifyProjectName(title);
    const dupSlug = await db.execute({ sql: 'SELECT id FROM creations WHERE slug = ? LIMIT 1', args: [slug] });
    if (dupSlug.rows.length > 0) {
      res.status(409).json({ error: 'A project with this name already exists. Choose a distinct title.' });
      return;
    }

    // Check download blocking privilege (requires Trusted Account)
    if (!requestedAllowDownload && !user.isTrusted && user.role !== 'admin') {
      res.status(403).json({
        error: 'Blocking HTML downloads requires a Trusted Account (verified email via simplstudios@protonmail.com and 5+ positively rated creations).',
      });
      return;
    }

    // Syntax check BEFORE malware or saving
    const validation = validateSubmission(htmlCode, cssCode, jsCode);
    if (!validation.valid) {
      res.status(400).json({
        error: 'Syntax errors detected. Publication blocked until resolved.',
        validationErrors: validation.errors,
      });
      return;
    }

    // Malware scan
    const malware = scanForMalware(htmlCode, cssCode, jsCode);
    if (malware.flagged) {
      const flagId = await generateUniqueId('security_flags');
      const now = new Date().toISOString();
      await db.execute({
        sql: `INSERT INTO security_flags (id, user_id, project_title, reasons, snippet, status, created_at)
              VALUES (?, ?, ?, ?, ?, 'open', ?)`,
        args: [
          flagId,
          user.id,
          title,
          JSON.stringify(malware.reasons),
          `${htmlCode}\n${jsCode}`.slice(0, 500),
          now,
        ],
      });
      await db.execute({
        sql: 'UPDATE users SET is_flagged = 1, flag_reason = ? WHERE id = ?',
        args: [malware.reasons.join(' '), user.id],
      });
      res.status(403).json({
        error: 'Malicious code pattern detected. Upload blocked and account flagged for admin review.',
        malwareReasons: malware.reasons,
      });
      return;
    }

    // Optional storage reduction (minification)
    if (applyMinify) {
      const minStats = minifyCodeBundle(htmlCode, cssCode, jsCode);
      htmlCode = minStats.html;
      cssCode = minStats.css;
      jsCode = minStats.js;
    }

    // Resolve collaborator handles before saving
    const collabResolution = await resolveCollaboratorHandles(user.id, req.body.collaboratorHandles);
    if (collabResolution.error) {
      res.status(400).json({ error: collabResolution.error });
      return;
    }

    // Remix attribution check
    let remixedCreditText = '';
    if (remixedFromId) {
      const origRes = await db.execute({
        sql: `SELECT c.title, c.copyright_credit, c.license, u.username FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ? LIMIT 1`,
        args: [remixedFromId],
      });
      if (origRes.rows.length > 0) {
        const orig = origRes.rows[0];
        const origLicense = COPYRIGHT_LICENSES.find((l) => l.id === String(orig.license || ''));
        if (Number(orig.copyright_credit) === 1 || origLicense?.requiresCredit) {
          remixedCreditText = `"${orig.title}" by @${orig.username}${origLicense ? ` (${origLicense.label})` : ''}`;
        }
      }
    }

    const id = await generateUniqueId('creations');
    const now = new Date().toISOString();
    const lineCount = countLines(htmlCode) + countLines(cssCode) + countLines(jsCode);
    const byteSize = Buffer.byteLength(htmlCode + cssCode + jsCode, 'utf8');

    await db.execute({
      sql: `INSERT INTO creations (
        id, author_id, title, slug, description, tags, html_code, css_code, js_code,
        is_single_file, line_count, byte_size, minified, visibility, invite_code,
        custom_page_enabled, allow_download, copyright_credit, license, remixed_from_id, remixed_credit_text,
        is_featured, is_pinned, thumbnail_url, views_count, likes_count, rating_sum, rating_count,
        comments_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, '', 0, 0, 0, 0, 0, ?, ?)`,
      args: [
        id,
        user.id,
        title,
        slug,
        description,
        JSON.stringify(tags),
        htmlCode,
        cssCode,
        jsCode,
        isSingleFile,
        lineCount,
        byteSize,
        applyMinify ? 1 : 0,
        visibility,
        inviteCode,
        customPageEnabled,
        requestedAllowDownload ? 1 : 0,
        copyrightCredit,
        license,
        remixedFromId,
        remixedCreditText,
        now,
        now,
      ],
    });

    for (const collab of collabResolution.collaborators) {
      await db.execute({
        sql: 'INSERT OR IGNORE INTO creation_collaborators (creation_id, user_id, created_at) VALUES (?, ?, ?)',
        args: [id, collab.id, now],
      });
    }

    appCache.invalidatePrefix('feed:');
    const created = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
      args: [id],
    });
    const collaboratorsMap = await fetchCollaboratorsMap([id]);
    res.status(201).json({
      item: mapCreationSummary(
        { ...(created.rows[0] as unknown as Record<string, unknown>), include_invite: true },
        undefined,
        undefined,
        collaboratorsMap
      ),
    });
  });

  app.patch('/api/creations/:id', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const existingRes = await db.execute({ sql: 'SELECT * FROM creations WHERE id = ?', args: [id] });
    if (existingRes.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    const existing = existingRes.rows[0] as unknown as Record<string, unknown>;
    const authorId = String(existing.author_id);
    const isOwner = authorId === req.user!.id;
    const isAdmin = req.user!.role === 'admin';
    const collabCheck = await db.execute({
      sql: 'SELECT 1 FROM creation_collaborators WHERE creation_id = ? AND user_id = ? LIMIT 1',
      args: [id, req.user!.id],
    });
    const isCollab = collabCheck.rows.length > 0;
    if (!isOwner && !isCollab && !isAdmin) {
      res.status(403).json({ error: 'Only the creator or collaborators can edit this project.' });
      return;
    }

    const title = req.body.title !== undefined ? String(req.body.title).trim() : String(existing.title);
    const description = req.body.description !== undefined ? String(req.body.description).trim() : String(existing.description);
    const tags = Array.isArray(req.body.tags)
      ? req.body.tags.map((t: unknown) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 8)
      : JSON.parse(String(existing.tags || '[]'));
    let htmlCode = req.body.htmlCode !== undefined ? String(req.body.htmlCode) : String(existing.html_code);
    let cssCode = req.body.cssCode !== undefined ? String(req.body.cssCode) : String(existing.css_code);
    let jsCode = req.body.jsCode !== undefined ? String(req.body.jsCode) : String(existing.js_code);
    const applyMinify = Boolean(req.body.minify);
    const visibility = (isOwner || isAdmin) && ['public', 'private', 'invite'].includes(String(req.body.visibility))
      ? String(req.body.visibility)
      : String(existing.visibility);
    const inviteCode = visibility === 'invite'
      ? (isOwner || isAdmin ? (String(req.body.inviteCode || existing.invite_code || '').trim() || generateRandomId(100000, 999999)) : String(existing.invite_code || ''))
      : '';
    const customPageEnabled = (isOwner || isAdmin) && req.body.customPageEnabled !== undefined ? (req.body.customPageEnabled ? 1 : 0) : Number(existing.custom_page_enabled);
    const requestedAllowDownload = (isOwner || isAdmin) && req.body.allowDownload !== undefined ? Boolean(req.body.allowDownload) : Number(existing.allow_download) === 1;
    const validLicenses = new Set(COPYRIGHT_LICENSES.map((l) => l.id));
    const license = req.body.license !== undefined && validLicenses.has(req.body.license)
      ? String(req.body.license)
      : String(existing.license || 'cc_by');
    const licenseInfo = COPYRIGHT_LICENSES.find((l) => l.id === license);
    const copyrightCredit = req.body.license !== undefined
      ? (licenseInfo?.requiresCredit ? 1 : 0)
      : (req.body.copyrightCredit !== undefined ? (req.body.copyrightCredit ? 1 : 0) : Number(existing.copyright_credit));

    if (isDefaultStarterTemplate(htmlCode, cssCode, jsCode)) {
      res.status(400).json({ error: 'Cannot save the unmodified starter template.' });
      return;
    }

    if ((isOwner || isAdmin) && !requestedAllowDownload && !req.user!.isTrusted && !isAdmin) {
      res.status(403).json({ error: 'Blocking HTML downloads requires a Trusted Account.' });
      return;
    }

    let resolvedCollaborators: CollaboratorRecord[] | null = null;
    if ((isOwner || isAdmin) && req.body.collaboratorHandles !== undefined) {
      const collabResolution = await resolveCollaboratorHandles(authorId, req.body.collaboratorHandles);
      if (collabResolution.error) {
        res.status(400).json({ error: collabResolution.error });
        return;
      }
      resolvedCollaborators = collabResolution.collaborators;
    }

    const slug = slugifyProjectName(title);
    const dupSlug = await db.execute({ sql: 'SELECT id FROM creations WHERE slug = ? AND id != ? LIMIT 1', args: [slug, id] });
    if (dupSlug.rows.length > 0) {
      res.status(409).json({ error: 'Another project already uses this name.' });
      return;
    }

    const validation = validateSubmission(htmlCode, cssCode, jsCode);
    if (!validation.valid) {
      res.status(400).json({ error: 'Syntax errors detected.', validationErrors: validation.errors });
      return;
    }

    const malware = scanForMalware(htmlCode, cssCode, jsCode);
    if (malware.flagged) {
      const flagId = await generateUniqueId('security_flags');
      await db.execute({
        sql: `INSERT INTO security_flags (id, user_id, project_title, reasons, snippet, status, created_at)
              VALUES (?, ?, ?, ?, ?, 'open', ?)`,
        args: [flagId, req.user!.id, title, JSON.stringify(malware.reasons), `${htmlCode}\n${jsCode}`.slice(0, 500), new Date().toISOString()],
      });
      await db.execute({ sql: 'UPDATE users SET is_flagged = 1, flag_reason = ? WHERE id = ?', args: [malware.reasons.join(' '), req.user!.id] });
      res.status(403).json({ error: 'Malware detected. Update blocked and account flagged.', malwareReasons: malware.reasons });
      return;
    }

    if (applyMinify) {
      const min = minifyCodeBundle(htmlCode, cssCode, jsCode);
      htmlCode = min.html;
      cssCode = min.css;
      jsCode = min.js;
    }

    const lineCount = countLines(htmlCode) + countLines(cssCode) + countLines(jsCode);
    const byteSize = Buffer.byteLength(htmlCode + cssCode + jsCode, 'utf8');
    const now = new Date().toISOString();

    await db.execute({
      sql: `UPDATE creations SET title = ?, slug = ?, description = ?, tags = ?, html_code = ?, css_code = ?, js_code = ?,
            line_count = ?, byte_size = ?, minified = ?, visibility = ?, invite_code = ?, custom_page_enabled = ?,
            allow_download = ?, copyright_credit = ?, license = ?, updated_at = ? WHERE id = ?`,
      args: [
        title, slug, description, JSON.stringify(tags), htmlCode, cssCode, jsCode,
        lineCount, byteSize, applyMinify ? 1 : 0, visibility, inviteCode, customPageEnabled,
        requestedAllowDownload ? 1 : 0, copyrightCredit, license, now, id,
      ],
    });

    if (resolvedCollaborators !== null) {
      await db.execute({ sql: 'DELETE FROM creation_collaborators WHERE creation_id = ?', args: [id] });
      for (const collab of resolvedCollaborators) {
        await db.execute({
          sql: 'INSERT OR IGNORE INTO creation_collaborators (creation_id, user_id, created_at) VALUES (?, ?, ?)',
          args: [id, collab.id, now],
        });
      }
    }

    appCache.invalidatePrefix('feed:');
    const updated = await db.execute({
      sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
            FROM creations c JOIN users u ON u.id = c.author_id WHERE c.id = ?`,
      args: [id],
    });
    const collaboratorsMap = await fetchCollaboratorsMap([id]);
    res.json({
      item: mapCreationSummary(
        { ...(updated.rows[0] as unknown as Record<string, unknown>), include_invite: isOwner || isCollab || isAdmin },
        undefined,
        undefined,
        collaboratorsMap
      ),
    });
  });

  app.delete('/api/creations/:id', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const existing = await db.execute({ sql: 'SELECT author_id FROM creations WHERE id = ?', args: [id] });
    if (existing.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    if (String(existing.rows[0].author_id) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Not authorized to delete this creation.' });
      return;
    }
    await db.execute({ sql: 'DELETE FROM creation_likes WHERE creation_id = ?', args: [id] });
    await db.execute({ sql: 'DELETE FROM creation_ratings WHERE creation_id = ?', args: [id] });
    await db.execute({ sql: 'DELETE FROM creation_saves WHERE creation_id = ?', args: [id] });
    await db.execute({ sql: 'DELETE FROM creation_collaborators WHERE creation_id = ?', args: [id] });
    await db.execute({ sql: 'DELETE FROM comments WHERE creation_id = ?', args: [id] });
    await db.execute({ sql: 'DELETE FROM creations WHERE id = ?', args: [id] });
    appCache.invalidatePrefix('feed:');
    res.json({ ok: true });
  });

  app.post('/api/creations/:id/pin', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const row = await db.execute({ sql: 'SELECT author_id, is_pinned FROM creations WHERE id = ?', args: [id] });
    if (row.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    if (String(row.rows[0].author_id) !== req.user!.id) {
      res.status(403).json({ error: 'Only the creator can pin projects to their profile.' });
      return;
    }
    const nextPinned = Number(row.rows[0].is_pinned) === 1 ? 0 : 1;
    await db.execute({ sql: 'UPDATE creations SET is_pinned = ? WHERE id = ?', args: [nextPinned, id] });
    appCache.invalidatePrefix('profile:');
    res.json({ isPinned: nextPinned === 1 });
  });

  app.post('/api/creations/:id/like', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const uid = req.user!.id;
    const existing = await db.execute({
      sql: 'SELECT 1 FROM creation_likes WHERE creation_id = ? AND user_id = ?',
      args: [id, uid],
    });
    let liked = false;
    if (existing.rows.length > 0) {
      await db.execute({ sql: 'DELETE FROM creation_likes WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
      await db.execute({ sql: 'UPDATE creations SET likes_count = MAX(0, likes_count - 1) WHERE id = ?', args: [id] });
    } else {
      await db.execute({
        sql: 'INSERT INTO creation_likes (creation_id, user_id, created_at) VALUES (?, ?, ?)',
        args: [id, uid, new Date().toISOString()],
      });
      await db.execute({ sql: 'UPDATE creations SET likes_count = likes_count + 1 WHERE id = ?', args: [id] });
      liked = true;
    }
    const ownerRes = await db.execute({ sql: 'SELECT author_id, likes_count FROM creations WHERE id = ?', args: [id] });
    if (ownerRes.rows.length > 0) {
      await recomputeTrustedStatus(String(ownerRes.rows[0].author_id));
    }
    appCache.invalidatePrefix('feed:');
    res.json({ liked, likesCount: Number(ownerRes.rows[0]?.likes_count ?? 0) });
  });

  app.post('/api/creations/:id/save', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const uid = req.user!.id;
    const existing = await db.execute({
      sql: 'SELECT 1 FROM creation_saves WHERE creation_id = ? AND user_id = ?',
      args: [id, uid],
    });
    let saved = false;
    if (existing.rows.length > 0) {
      await db.execute({ sql: 'DELETE FROM creation_saves WHERE creation_id = ? AND user_id = ?', args: [id, uid] });
    } else {
      await db.execute({
        sql: 'INSERT INTO creation_saves (creation_id, user_id, created_at) VALUES (?, ?, ?)',
        args: [id, uid, new Date().toISOString()],
      });
      saved = true;
    }
    res.json({ saved });
  });

  app.post('/api/creations/:id/rate', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const uid = req.user!.id;
    const rating = Math.round(Number(req.body.rating));
    if (rating < 1 || rating > 5) {
      res.status(400).json({ error: 'Rating must be between 1 and 5.' });
      return;
    }

    const creationRes = await db.execute({
      sql: 'SELECT author_id FROM creations WHERE id = ? LIMIT 1',
      args: [id],
    });
    if (creationRes.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    const collabRes = await db.execute({
      sql: 'SELECT 1 FROM creation_collaborators WHERE creation_id = ? AND user_id = ? LIMIT 1',
      args: [id, uid],
    });
    if (String(creationRes.rows[0].author_id) === uid || collabRes.rows.length > 0) {
      res.status(403).json({ error: 'Publishers and collaborators cannot rate their own projects.' });
      return;
    }

    const prev = await db.execute({
      sql: 'SELECT rating FROM creation_ratings WHERE creation_id = ? AND user_id = ?',
      args: [id, uid],
    });
    const now = new Date().toISOString();
    if (prev.rows.length > 0) {
      const oldRating = Number(prev.rows[0].rating);
      await db.execute({
        sql: 'UPDATE creation_ratings SET rating = ?, created_at = ? WHERE creation_id = ? AND user_id = ?',
        args: [rating, now, id, uid],
      });
      await db.execute({
        sql: 'UPDATE creations SET rating_sum = rating_sum - ? + ? WHERE id = ?',
        args: [oldRating, rating, id],
      });
    } else {
      await db.execute({
        sql: 'INSERT INTO creation_ratings (creation_id, user_id, rating, created_at) VALUES (?, ?, ?, ?)',
        args: [id, uid, rating, now],
      });
      await db.execute({
        sql: 'UPDATE creations SET rating_sum = rating_sum + ?, rating_count = rating_count + 1 WHERE id = ?',
        args: [rating, id],
      });
    }

    const updated = await db.execute({
      sql: 'SELECT author_id, rating_sum, rating_count FROM creations WHERE id = ?',
      args: [id],
    });
    if (updated.rows.length > 0) {
      await recomputeTrustedStatus(String(updated.rows[0].author_id));
    }
    const rSum = Number(updated.rows[0]?.rating_sum ?? 0);
    const rCnt = Number(updated.rows[0]?.rating_count ?? 0);
    appCache.invalidatePrefix('feed:');
    res.json({
      userRating: rating,
      avgRating: rCnt > 0 ? Number((rSum / rCnt).toFixed(1)) : 0,
      ratingCount: rCnt,
    });
  });

  // Comments
  app.get('/api/creations/:id/comments', async (req: AuthedRequest, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const uid = req.user?.id || '';
    const rows = await db.execute({
      sql: `SELECT cm.*, u.username, u.avatar_url, u.is_trusted
            FROM comments cm
            JOIN users u ON u.id = cm.user_id
            WHERE cm.creation_id = ? AND u.is_banned = 0
            AND cm.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
            ORDER BY cm.created_at DESC`,
      args: [id, uid],
    });
    res.json({
      comments: rows.rows.map((r) => ({
        id: String(r.id),
        creationId: String(r.creation_id),
        userId: String(r.user_id),
        username: String(r.username),
        avatarUrl: String(r.avatar_url || ''),
        isTrusted: Number(r.is_trusted) === 1,
        body: String(r.body),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/creations/:id/comments', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const creationId = String(req.params.id);
    const body = String(req.body.body || '').trim();
    if (body.length < 1 || body.length > 600) {
      res.status(400).json({ error: 'Comment must be 1 to 600 characters.' });
      return;
    }

    // Comment spam cooldown check
    const lastCommentRes = await db.execute({
      sql: 'SELECT created_at FROM comments WHERE user_id = ? ORDER BY created_at DESC LIMIT 1',
      args: [req.user!.id],
    });
    if (lastCommentRes.rows.length > 0) {
      const elapsed = Date.now() - Date.parse(String(lastCommentRes.rows[0].created_at));
      if (Number.isFinite(elapsed) && elapsed < COMMENT_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(1, Math.ceil((COMMENT_COOLDOWN_MS - elapsed) / 1000));
        res.status(429).json({
          error: `Please wait ${retryAfterSeconds}s before posting another comment.`,
          retryAfterSeconds,
        });
        return;
      }
    }

    const id = await generateUniqueId('comments');
    const now = new Date().toISOString();
    await db.execute({
      sql: 'INSERT INTO comments (id, creation_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)',
      args: [id, creationId, req.user!.id, body, now],
    });
    await db.execute({
      sql: 'UPDATE creations SET comments_count = comments_count + 1 WHERE id = ?',
      args: [creationId],
    });
    appCache.invalidatePrefix('feed:');
    res.status(201).json({
      comment: {
        id,
        creationId,
        userId: req.user!.id,
        username: req.user!.username,
        avatarUrl: req.user!.avatarUrl,
        isTrusted: req.user!.isTrusted,
        body,
        createdAt: now,
      },
    });
  });

  app.delete('/api/comments/:commentId', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const cid = String(req.params.commentId);
    const row = await db.execute({ sql: 'SELECT user_id, creation_id FROM comments WHERE id = ?', args: [cid] });
    if (row.rows.length === 0) {
      res.status(404).json({ error: 'Comment not found.' });
      return;
    }
    if (String(row.rows[0].user_id) !== req.user!.id && req.user!.role !== 'admin') {
      res.status(403).json({ error: 'Not authorized.' });
      return;
    }
    const creationId = String(row.rows[0].creation_id);
    await db.execute({ sql: 'DELETE FROM comments WHERE id = ?', args: [cid] });
    await db.execute({ sql: 'UPDATE creations SET comments_count = MAX(0, comments_count - 1) WHERE id = ?', args: [creationId] });
    appCache.invalidatePrefix('feed:');
    res.json({ ok: true });
  });

  // Resolve single exact @handle for collaborator invite
  app.get('/api/users/resolve', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const handle = String(req.query.handle || '').trim().replace(/^@+/, '').toLowerCase();
    if (!handle) {
      res.status(400).json({ error: 'Enter a creator @handle.' });
      return;
    }
    const uRes = await db.execute({
      sql: 'SELECT id, username, avatar_url, is_trusted FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1',
      args: [handle],
    });
    if (uRes.rows.length === 0) {
      res.status(404).json({ error: `Creator @${handle} not found.` });
      return;
    }
    const row = uRes.rows[0];
    if (String(row.id) === req.user!.id) {
      res.status(400).json({ error: 'You are already the publisher of this creation.' });
      return;
    }
    res.json({
      user: {
        id: String(row.id),
        username: String(row.username),
        avatarUrl: String(row.avatar_url || ''),
        isTrusted: Number(row.is_trusted) === 1,
      },
    });
  });

  // Profiles, Follows, Friends, Blocks
  app.get('/api/users/:username', async (req: AuthedRequest, res) => {
    const db = getDb();
    const username = String(req.params.username).toLowerCase();
    const userRes = await db.execute({
      sql: 'SELECT * FROM users WHERE username_lower = ? AND is_banned = 0 LIMIT 1',
      args: [username],
    });
    if (userRes.rows.length === 0) {
      res.status(404).json({ error: 'Creator not found.' });
      return;
    }
    const profileUser = mapUserRow(userRes.rows[0] as unknown as Record<string, unknown>);
    const viewerId = req.user?.id || null;
    const isOwner = viewerId === profileUser.id;

    const [followersRes, followingRes, creationsRes] = await Promise.all([
      db.execute({ sql: 'SELECT COUNT(*) as cnt FROM follows WHERE following_id = ?', args: [profileUser.id] }),
      db.execute({ sql: 'SELECT COUNT(*) as cnt FROM follows WHERE follower_id = ?', args: [profileUser.id] }),
      db.execute({
        sql: `SELECT c.*, u.username as author_username, u.avatar_url as author_avatar_url, u.is_trusted as author_trusted
              FROM creations c JOIN users u ON u.id = c.author_id
              WHERE c.author_id = ? ${isOwner || req.user?.role === 'admin' ? '' : "AND c.visibility = 'public'"}
              ORDER BY c.is_pinned DESC, c.created_at DESC`,
        args: [profileUser.id],
      }),
    ]);

    let isFollowing = false;
    let followsViewer = false;
    let isBlocked = false;
    if (viewerId && !isOwner) {
      const [f1, f2, blk] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [viewerId, profileUser.id] }),
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [profileUser.id, viewerId] }),
        db.execute({ sql: 'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', args: [viewerId, profileUser.id] }),
      ]);
      isFollowing = f1.rows.length > 0;
      followsViewer = f2.rows.length > 0;
      isBlocked = blk.rows.length > 0;
    }

    const followersCount = profileUser.hideFollowerCount && !isOwner ? null : Number(followersRes.rows[0]?.cnt ?? 0);
    const followingCount = Number(followingRes.rows[0]?.cnt ?? 0);
    const creationIds = creationsRes.rows.map((r) => String(r.id));
    const collaboratorsMap = await fetchCollaboratorsMap(creationIds);
    const projects = creationsRes.rows.map((r) =>
      mapCreationSummary({ ...(r as unknown as Record<string, unknown>), include_invite: isOwner }, undefined, undefined, collaboratorsMap)
    );

    res.json({
      profile: {
        id: profileUser.id,
        username: profileUser.username,
        avatarUrl: profileUser.avatarUrl,
        bio: profileUser.bio,
        isTrusted: profileUser.isTrusted,
        hideFollowerCount: profileUser.hideFollowerCount,
        dmPolicy: profileUser.dmPolicy,
        followersCount,
        followingCount,
        isFollowing,
        isFriend: isFollowing && followsViewer,
        isBlocked,
      },
      pinnedProjects: projects.filter((p) => p.isPinned),
      projects,
    });
  });

  app.post('/api/users/:id/follow', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const uid = req.user!.id;
    if (targetId === uid) {
      res.status(400).json({ error: 'Cannot follow yourself.' });
      return;
    }
    const existing = await db.execute({
      sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?',
      args: [uid, targetId],
    });
    let following = false;
    if (existing.rows.length > 0) {
      await db.execute({ sql: 'DELETE FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, targetId] });
    } else {
      await db.execute({
        sql: 'INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)',
        args: [uid, targetId, new Date().toISOString()],
      });
      following = true;
    }
    const mutual = await db.execute({
      sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?',
      args: [targetId, uid],
    });
    res.json({ following, isFriend: following && mutual.rows.length > 0 });
  });

  app.post('/api/users/:id/block', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const targetId = String(req.params.id);
    const uid = req.user!.id;
    if (targetId === uid) {
      res.status(400).json({ error: 'Cannot block yourself.' });
      return;
    }
    const existing = await db.execute({
      sql: 'SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?',
      args: [uid, targetId],
    });
    let blocked = false;
    if (existing.rows.length > 0) {
      await db.execute({ sql: 'DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', args: [uid, targetId] });
    } else {
      await db.execute({
        sql: 'INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)',
        args: [uid, targetId, new Date().toISOString()],
      });
      // Remove mutual follow when blocking
      await db.execute({ sql: 'DELETE FROM follows WHERE (follower_id = ? AND following_id = ?) OR (follower_id = ? AND following_id = ?)', args: [uid, targetId, targetId, uid] });
      blocked = true;
    }
    appCache.invalidatePrefix('feed:');
    res.json({ blocked });
  });

  // Direct Messages (request-based, exact handle/ID search, text/markdown/gif/html)
  app.get('/api/messages/threads', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;

    // Only accepted DM contacts or peers with existing conversation history (no master user list)
    const [acceptedReqRes, msgPeersRes] = await Promise.all([
      db.execute({
        sql: `SELECT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id
              FROM dm_requests
              WHERE (sender_id = ? OR recipient_id = ?) AND status = 'accepted'`,
        args: [uid, uid, uid],
      }),
      db.execute({
        sql: `SELECT DISTINCT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS peer_id
              FROM messages
              WHERE sender_id = ? OR recipient_id = ?`,
        args: [uid, uid, uid],
      }),
    ]);

    const peerIds = Array.from(
      new Set([
        ...acceptedReqRes.rows.map((r) => String(r.peer_id)),
        ...msgPeersRes.rows.map((r) => String(r.peer_id)),
      ])
    ).filter((id) => id && id !== uid);

    if (peerIds.length === 0) {
      res.json({ contacts: [] });
      return;
    }

    const placeholders = peerIds.map(() => '?').join(',');
    const usersRes = await db.execute({
      sql: `SELECT id, username, avatar_url, is_trusted, dm_policy FROM users
            WHERE id IN (${placeholders}) AND is_banned = 0
            AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
            AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
            ORDER BY username_lower ASC`,
      args: [...peerIds, uid, uid],
    });

    const [followsOut, followsIn] = await Promise.all([
      db.execute({ sql: 'SELECT following_id FROM follows WHERE follower_id = ?', args: [uid] }),
      db.execute({ sql: 'SELECT follower_id FROM follows WHERE following_id = ?', args: [uid] }),
    ]);
    const outSet = new Set(followsOut.rows.map((r) => String(r.following_id)));
    const inSet = new Set(followsIn.rows.map((r) => String(r.follower_id)));

    const contacts = usersRes.rows.map((u) => {
      const id = String(u.id);
      const isFollowing = outSet.has(id);
      const followsMe = inSet.has(id);
      return {
        id,
        username: String(u.username),
        avatarUrl: String(u.avatar_url || ''),
        isTrusted: Number(u.is_trusted) === 1,
        dmPolicy: String(u.dm_policy || 'everyone'),
        isFollowing,
        isFriend: isFollowing && followsMe,
      };
    });

    res.json({ contacts });
  });

  app.get('/api/messages/search', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const rawQuery = String(req.query.q || '').trim().replace(/^[@#]/, '').toLowerCase();
    if (!rawQuery) {
      res.status(400).json({ error: 'Enter an exact @username or Account ID.' });
      return;
    }

    const userRes = await db.execute({
      sql: `SELECT id, username, avatar_url, is_trusted, dm_policy
            FROM users
            WHERE (id = ? OR username_lower = ?) AND id != ? AND is_banned = 0
            AND id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
            AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
            LIMIT 1`,
      args: [rawQuery, rawQuery, uid, uid, uid],
    });

    if (userRes.rows.length === 0) {
      res.status(404).json({ error: 'No creator found matching that exact handle or Account ID.' });
      return;
    }

    const peer = userRes.rows[0];
    const peerId = String(peer.id);

    const reqRes = await db.execute({
      sql: `SELECT id, sender_id, recipient_id, status FROM dm_requests
            WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
            LIMIT 1`,
      args: [uid, peerId, peerId, uid],
    });

    const existingReq = reqRes.rows[0];
    res.json({
      match: {
        id: peerId,
        username: String(peer.username),
        avatarUrl: String(peer.avatar_url || ''),
        isTrusted: Number(peer.is_trusted) === 1,
        dmPolicy: String(peer.dm_policy || 'everyone'),
        requestStatus: existingReq ? String(existingReq.status) : 'none',
        requestDirection: existingReq
          ? String(existingReq.sender_id) === uid
            ? 'outgoing'
            : 'incoming'
          : null,
        requestId: existingReq ? String(existingReq.id) : null,
      },
    });
  });

  app.get('/api/messages/requests', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const rows = await db.execute({
      sql: `SELECT r.*,
              CASE WHEN r.sender_id = ? THEN u_rec.id ELSE u_snd.id END AS peer_id,
              CASE WHEN r.sender_id = ? THEN u_rec.username ELSE u_snd.username END AS peer_username,
              CASE WHEN r.sender_id = ? THEN u_rec.avatar_url ELSE u_snd.avatar_url END AS peer_avatar_url,
              CASE WHEN r.sender_id = ? THEN u_rec.is_trusted ELSE u_snd.is_trusted END AS peer_trusted
            FROM dm_requests r
            JOIN users u_snd ON u_snd.id = r.sender_id
            JOIN users u_rec ON u_rec.id = r.recipient_id
            WHERE (r.sender_id = ? OR r.recipient_id = ?) AND r.status = 'pending'
            ORDER BY r.created_at DESC`,
      args: [uid, uid, uid, uid, uid, uid],
    });

    res.json({
      requests: rows.rows.map((r) => ({
        id: String(r.id),
        senderId: String(r.sender_id),
        recipientId: String(r.recipient_id),
        peerId: String(r.peer_id),
        peerUsername: String(r.peer_username),
        peerAvatarUrl: String(r.peer_avatar_url || ''),
        peerTrusted: Number(r.peer_trusted) === 1,
        direction: String(r.sender_id) === uid ? 'outgoing' : 'incoming',
        status: String(r.status),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/messages/requests', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const recipientId = String(req.body.recipientId || '').trim();
    if (!recipientId || recipientId === uid) {
      res.status(400).json({ error: 'Valid recipient ID required.' });
      return;
    }

    const peerRes = await db.execute({
      sql: 'SELECT dm_policy, is_banned FROM users WHERE id = ? LIMIT 1',
      args: [recipientId],
    });
    if (peerRes.rows.length === 0 || Number(peerRes.rows[0].is_banned) === 1) {
      res.status(404).json({ error: 'Creator not found.' });
      return;
    }

    const blk = await db.execute({
      sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      args: [uid, recipientId, recipientId, uid],
    });
    if (blk.rows.length > 0) {
      res.status(403).json({ error: 'Cannot request DMs with a blocked user.' });
      return;
    }

    const policy = String(peerRes.rows[0].dm_policy || 'everyone');
    if (policy === 'open') {
      res.json({ status: 'accepted', openDm: true, id: `open-${recipientId}` });
      return;
    }
    if (policy === 'disabled') {
      res.status(403).json({ error: 'This creator has disabled direct messages.' });
      return;
    }
    if (policy === 'followers') {
      const f = await db.execute({
        sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?',
        args: [uid, recipientId],
      });
      if (f.rows.length === 0) {
        res.status(403).json({ error: 'This creator only accepts DM requests from followers.' });
        return;
      }
    }
    if (policy === 'friends') {
      const [f1, f2] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, recipientId] }),
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [recipientId, uid] }),
      ]);
      if (f1.rows.length === 0 || f2.rows.length === 0) {
        res.status(403).json({ error: 'This creator only accepts DM requests from mutual friends.' });
        return;
      }
    }

    const existing = await db.execute({
      sql: `SELECT id, status, sender_id FROM dm_requests
            WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
            LIMIT 1`,
      args: [uid, recipientId, recipientId, uid],
    });

    const now = new Date().toISOString();
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      const st = String(row.status);
      if (st === 'accepted') {
        res.json({ status: 'accepted', id: String(row.id) });
        return;
      }
      if (st === 'pending') {
        res.json({ status: 'pending', id: String(row.id) });
        return;
      }
      await db.execute({
        sql: `UPDATE dm_requests SET sender_id = ?, recipient_id = ?, status = 'pending', updated_at = ? WHERE id = ?`,
        args: [uid, recipientId, now, String(row.id)],
      });
      res.status(201).json({ status: 'pending', id: String(row.id) });
      return;
    }

    const id = await generateUniqueId('dm_requests');
    await db.execute({
      sql: `INSERT INTO dm_requests (id, sender_id, recipient_id, status, created_at, updated_at)
            VALUES (?, ?, ?, 'pending', ?, ?)`,
      args: [id, uid, recipientId, now, now],
    });
    res.status(201).json({ status: 'pending', id });
  });

  app.post('/api/messages/requests/:requestId/respond', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const requestId = String(req.params.requestId);
    const action = req.body.action === 'accept' ? 'accepted' : 'declined';

    const rowRes = await db.execute({
      sql: 'SELECT recipient_id FROM dm_requests WHERE id = ? LIMIT 1',
      args: [requestId],
    });
    if (rowRes.rows.length === 0) {
      res.status(404).json({ error: 'DM request not found.' });
      return;
    }
    if (String(rowRes.rows[0].recipient_id) !== uid) {
      res.status(403).json({ error: 'Only the recipient can respond to this DM request.' });
      return;
    }

    await db.execute({
      sql: 'UPDATE dm_requests SET status = ?, updated_at = ? WHERE id = ?',
      args: [action, new Date().toISOString(), requestId],
    });
    res.json({ ok: true, status: action });
  });

  app.get('/api/messages/:peerId', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const peerId = String(req.params.peerId);
    const blk = await db.execute({
      sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      args: [uid, peerId, peerId, uid],
    });
    if (blk.rows.length > 0) {
      res.status(403).json({ error: 'Messaging is unavailable because a user block is active.' });
      return;
    }

    const rows = await db.execute({
      sql: `SELECT * FROM messages
            WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
            ORDER BY created_at ASC LIMIT 120`,
      args: [uid, peerId, peerId, uid],
    });
    res.json({
      messages: rows.rows.map((r) => ({
        id: String(r.id),
        senderId: String(r.sender_id),
        recipientId: String(r.recipient_id),
        body: String(r.body),
        isHtml: Number(r.is_html) === 1,
        format: String(r.message_format || (Number(r.is_html) === 1 ? 'html' : 'text')),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/messages/:peerId', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const peerId = String(req.params.peerId);
    const body = String(req.body.body || '').trim();
    const format: 'text' | 'markdown' | 'gif' | 'html' =
      req.body.format === 'markdown' || req.body.format === 'gif' || req.body.format === 'html'
        ? req.body.format
        : req.body.isHtml
          ? 'html'
          : 'text';
    const isHtml = format === 'html';

    if (!body || body.length > 4000) {
      res.status(400).json({ error: 'Message must be 1 to 4000 characters.' });
      return;
    }

    if (format === 'gif') {
      if (!/^https:\/\/[^\s<>"']+$/i.test(body)) {
        res.status(400).json({ error: 'GIF URL must be a valid https:// link.' });
        return;
      }
    }

    const peerRes = await db.execute({
      sql: 'SELECT dm_policy, is_banned FROM users WHERE id = ? LIMIT 1',
      args: [peerId],
    });
    if (peerRes.rows.length === 0 || Number(peerRes.rows[0].is_banned) === 1) {
      res.status(404).json({ error: 'Recipient not found.' });
      return;
    }

    const blk = await db.execute({
      sql: 'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)',
      args: [uid, peerId, peerId, uid],
    });
    if (blk.rows.length > 0) {
      res.status(403).json({ error: 'Cannot message a blocked user.' });
      return;
    }

    const policy = String(peerRes.rows[0].dm_policy || 'everyone');
    if (policy === 'disabled') {
      res.status(403).json({ error: 'This creator has disabled direct messages.' });
      return;
    }
    if (policy !== 'open') {
      const [acceptedReq, prevMsg] = await Promise.all([
        db.execute({
          sql: `SELECT 1 FROM dm_requests
                WHERE ((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))
                AND status = 'accepted' LIMIT 1`,
          args: [uid, peerId, peerId, uid],
        }),
        db.execute({
          sql: `SELECT 1 FROM messages
                WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
                LIMIT 1`,
          args: [uid, peerId, peerId, uid],
        }),
      ]);

      if (acceptedReq.rows.length === 0 && prevMsg.rows.length === 0) {
        res.status(403).json({ error: 'This creator must accept your DM request before you can message them.' });
        return;
      }
    }
    if (policy === 'followers') {
      const f = await db.execute({
        sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?',
        args: [uid, peerId],
      });
      if (f.rows.length === 0) {
        res.status(403).json({ error: 'This creator only accepts DMs from followers.' });
        return;
      }
    }
    if (policy === 'friends') {
      const [f1, f2] = await Promise.all([
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [uid, peerId] }),
        db.execute({ sql: 'SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?', args: [peerId, uid] }),
      ]);
      if (f1.rows.length === 0 || f2.rows.length === 0) {
        res.status(403).json({ error: 'This creator only accepts DMs from mutual friends.' });
        return;
      }
    }

    if (isHtml) {
      const malware = scanForMalware(body, '', '');
      if (malware.flagged) {
        res.status(400).json({ error: 'HTML message blocked by security scanner.' });
        return;
      }
    }

    const id = await generateUniqueId('messages');
    const now = new Date().toISOString();
    await db.execute({
      sql: 'INSERT INTO messages (id, sender_id, recipient_id, body, is_html, message_format, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      args: [id, uid, peerId, body, isHtml ? 1 : 0, format, now],
    });

    res.status(201).json({
      message: { id, senderId: uid, recipientId: peerId, body, isHtml, format, createdAt: now },
    });
  });

  // Community Reports
  app.post('/api/reports', requireAuth, async (req: AuthedRequest, res) => {
    const db = getDb();
    const targetType = ['creation', 'user', 'comment'].includes(String(req.body.targetType))
      ? String(req.body.targetType)
      : 'creation';
    const targetId = String(req.body.targetId || '').trim();
    const reason = String(req.body.reason || '').trim();
    if (!targetId || reason.length < 4) {
      res.status(400).json({ error: 'Please include a target and reason for the report.' });
      return;
    }
    const id = await generateUniqueId('reports');
    await db.execute({
      sql: `INSERT INTO reports (id, reporter_id, target_type, target_id, reason, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'open', ?)`,
      args: [id, req.user!.id, targetType, targetId, reason.slice(0, 500), new Date().toISOString()],
    });
    res.status(201).json({ ok: true, id });
  });

  // Admin Moderation Routes
  app.get('/api/admin/overview', requireAdmin, async (_req, res) => {
    const db = getDb();
    const [usersRes, reportsRes, flagsRes, creationsRes] = await Promise.all([
      db.execute('SELECT * FROM users ORDER BY created_at DESC'),
      db.execute(`SELECT r.*, u.username as reporter_username FROM reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.created_at DESC`),
      db.execute(`SELECT f.*, u.username as author_username FROM security_flags f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC`),
      db.execute(`SELECT c.id, c.title, c.author_id, u.username as author_username, c.visibility, c.is_featured, c.views_count, c.likes_count, c.created_at
                  FROM creations c JOIN users u ON u.id = c.author_id ORDER BY c.created_at DESC LIMIT 100`),
    ]);

    res.json({
      users: usersRes.rows.map((u) => ({
        ...mapUserRow(u as unknown as Record<string, unknown>),
        flagReason: String(u.flag_reason || ''),
      })),
      reports: reportsRes.rows.map((r) => ({
        id: String(r.id),
        reporterId: String(r.reporter_id),
        reporterUsername: String(r.reporter_username || 'unknown'),
        targetType: String(r.target_type),
        targetId: String(r.target_id),
        reason: String(r.reason),
        status: String(r.status),
        createdAt: String(r.created_at),
      })),
      securityFlags: flagsRes.rows.map((f) => ({
        id: String(f.id),
        userId: String(f.user_id),
        username: String(f.author_username || 'unknown'),
        projectTitle: String(f.project_title),
        reasons: JSON.parse(String(f.reasons || '[]')),
        snippet: String(f.snippet || ''),
        status: String(f.status),
        createdAt: String(f.created_at),
      })),
      creations: creationsRes.rows.map((c) => ({
        id: String(c.id),
        title: String(c.title),
        authorId: String(c.author_id),
        authorUsername: String(c.author_username),
        visibility: String(c.visibility),
        isFeatured: Number(c.is_featured) === 1,
        viewsCount: Number(c.views_count || 0),
        likesCount: Number(c.likes_count || 0),
        createdAt: String(c.created_at),
      })),
    });
  });

  app.post('/api/admin/users/:id/ban', requireAdmin, async (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const target = await db.execute({ sql: 'SELECT role, is_banned FROM users WHERE id = ?', args: [id] });
    if (target.rows.length === 0) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (String(target.rows[0].role) === 'admin') {
      res.status(400).json({ error: 'Cannot ban admin account.' });
      return;
    }
    const nextBanned = Number(target.rows[0].is_banned) === 1 ? 0 : 1;
    await db.execute({ sql: 'UPDATE users SET is_banned = ? WHERE id = ?', args: [nextBanned, id] });
    if (nextBanned === 1) {
      await db.execute({ sql: 'DELETE FROM sessions WHERE user_id = ?', args: [id] });
    }
    appCache.invalidatePrefix('feed:');
    res.json({ isBanned: nextBanned === 1 });
  });

  app.post('/api/admin/users/:id/verify-email', requireAdmin, async (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    await db.execute({ sql: 'UPDATE users SET email_verified = 1, verification_requested = 0 WHERE id = ?', args: [id] });
    const stats = await recomputeTrustedStatus(id);
    appCache.invalidatePrefix('feed:');
    res.json({ emailVerified: true, isTrusted: stats.isTrusted, positiveCount: stats.positiveCount });
  });

  app.post('/api/admin/users/:id/clear-flag', requireAdmin, async (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    await db.execute({ sql: "UPDATE users SET is_flagged = 0, flag_reason = '' WHERE id = ?", args: [id] });
    await db.execute({ sql: "UPDATE security_flags SET status = 'reviewed' WHERE user_id = ?", args: [id] });
    res.json({ ok: true });
  });

  app.post('/api/admin/creations/:id/feature', requireAdmin, async (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const cur = await db.execute({ sql: 'SELECT is_featured FROM creations WHERE id = ?', args: [id] });
    if (cur.rows.length === 0) {
      res.status(404).json({ error: 'Creation not found.' });
      return;
    }
    const next = Number(cur.rows[0].is_featured) === 1 ? 0 : 1;
    await db.execute({ sql: 'UPDATE creations SET is_featured = ? WHERE id = ?', args: [next, id] });
    appCache.invalidatePrefix('feed:');
    res.json({ isFeatured: next === 1 });
  });

  app.post('/api/admin/reports/:id/resolve', requireAdmin, async (req, res) => {
    const db = getDb();
    const id = String(req.params.id);
    const action = String(req.body.action || 'dismiss');
    await db.execute({ sql: 'UPDATE reports SET status = ? WHERE id = ?', args: [action === 'dismiss' ? 'dismissed' : 'resolved', id] });
    res.json({ ok: true });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Codeby by SimplStudios listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Codeby server:', err);
  process.exit(1);
});

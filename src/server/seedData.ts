import crypto from 'node:crypto';
import { getDb } from './db';

export function hashPassword(password: string): string {
  const iterations = 100_000;
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  return `pbkdf2$${iterations}$${salt.toString('hex')}$${hash.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash) return false;
  if (storedHash.startsWith('pbkdf2$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 1_000_000) return false;
    const salt = Buffer.from(parts[2], 'hex');
    const original = Buffer.from(parts[3], 'hex');
    if (salt.length === 0 || original.length === 0) return false;
    const candidate = crypto.pbkdf2Sync(password, salt, iterations, original.length, 'sha256');
    if (candidate.length !== original.length) return false;
    return crypto.timingSafeEqual(candidate, original);
  }
  if (!storedHash.includes(':')) return false;
  const [salt, originalHash] = storedHash.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHash, 'hex');
  if (candidate.length !== original.length) return false;
  return crypto.timingSafeEqual(candidate, original);
}

export async function seedInitialData(): Promise<void> {
  const db = getDb();

  // Remove any previously seeded demo bot accounts/projects if present
  const demoEmails = ['maya@functionjunction.demo', 'kairo@functionjunction.demo'];
  for (const email of demoEmails) {
    const uRes = await db.execute({ sql: 'SELECT id FROM users WHERE email = ?', args: [email] });
    for (const row of uRes.rows) {
      const uid = String(row.id);
      await db.execute({ sql: 'DELETE FROM comments WHERE user_id = ?', args: [uid] });
      await db.execute({ sql: 'DELETE FROM messages WHERE sender_id = ? OR recipient_id = ?', args: [uid, uid] });
      await db.execute({ sql: 'DELETE FROM follows WHERE follower_id = ? OR following_id = ?', args: [uid, uid] });
      await db.execute({ sql: 'DELETE FROM creations WHERE author_id = ?', args: [uid] });
      await db.execute({ sql: 'DELETE FROM users WHERE id = ?', args: [uid] });
    }
  }
  for (const demoCreationId of ['592841', '738194', '248912', '915403']) {
    await db.execute({ sql: 'DELETE FROM comments WHERE creation_id = ?', args: [demoCreationId] });
    await db.execute({ sql: 'DELETE FROM creations WHERE id = ?', args: [demoCreationId] });
  }

  // Ensure the primary SimplStudios admin account exists (no fake creations or inflated metrics)
  const adminCheck = await db.execute({
    sql: "SELECT id, bio FROM users WHERE email = 'simplstudios@protonmail.com' LIMIT 1",
  });
  if (adminCheck.rows.length > 0) {
    const curBio = String(adminCheck.rows[0].bio || '');
    if (/junction/i.test(curBio)) {
      await db.execute({
        sql: "UPDATE users SET bio = 'Official Codeby studio account.' WHERE id = ?",
        args: [String(adminCheck.rows[0].id)],
      });
    }
    return;
  }

  const now = new Date().toISOString();
  const envAdminPass = (process.env.ADMIN_PASSWORD || '').trim();
  const adminHash = envAdminPass ? hashPassword(envAdminPass) : '';

  await db.execute({
    sql: `INSERT OR IGNORE INTO users (
            id, username, username_lower, email, password_hash, role, avatar_url, bio,
            is_trusted, email_verified, verification_requested, is_banned, is_flagged,
            hide_follower_count, dm_policy, created_at
          ) VALUES (?, ?, ?, ?, ?, 'admin', ?, ?, 1, 1, 0, 0, 0, 0, 'everyone', ?)`,
    args: [
      '849201',
      'SimplStudios',
      'simplstudios',
      'simplstudios@protonmail.com',
      adminHash,
      '/src/assets/images/avatar_simpl_creator_1797092194760.jpg',
      'Official Codeby studio account.',
      now,
    ],
  });
}

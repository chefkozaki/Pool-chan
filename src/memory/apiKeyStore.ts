import { env } from '../config/env.js';
import { decryptSecret, encryptSecret, maskApiKey } from '../utils/crypto.js';
import { getDb } from './db.js';

export interface MaskedUserKey {
  id: number;
  masked: string;
  label: string | null;
  createdAt: number;
}

export function addUserKey(
  userId: string,
  apiKey: string,
  label?: string,
  secret = env.apiKeyEncryptSecret,
): number {
  const cleanKey = apiKey.trim();
  if (!cleanKey) throw new Error('API key không được để trống.');

  const payload = encryptSecret(cleanKey, secret);
  const db = getDb();
  const info = db
    .prepare(`
      INSERT INTO user_api_keys (user_id, encrypted_key, iv, auth_tag, label, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(userId, payload.encryptedKey, payload.iv, payload.authTag, label?.trim() || null, Date.now());

  return Number(info.lastInsertRowid);
}

export function listUserKeys(
  userId: string,
  secret = env.apiKeyEncryptSecret,
): MaskedUserKey[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT id, encrypted_key, iv, auth_tag, label, created_at
      FROM user_api_keys
      WHERE user_id = ?
      ORDER BY id ASC
    `)
    .all(userId) as Array<{
    id: number;
    encrypted_key: string;
    iv: string;
    auth_tag: string;
    label: string | null;
    created_at: number;
  }>;

  return rows.map((row) => {
    let masked = '****';
    try {
      const plain = decryptSecret(
        { encryptedKey: row.encrypted_key, iv: row.iv, authTag: row.auth_tag },
        secret,
      );
      masked = maskApiKey(plain);
    } catch {
      masked = '[Không thể giải mã]';
    }
    return {
      id: row.id,
      masked,
      label: row.label,
      createdAt: row.created_at,
    };
  });
}

export function getDecryptedUserKeys(
  userId: string,
  secret = env.apiKeyEncryptSecret,
): string[] {
  if (!secret) return [];
  const db = getDb();
  const rows = db
    .prepare('SELECT encrypted_key, iv, auth_tag FROM user_api_keys WHERE user_id = ? ORDER BY id ASC')
    .all(userId) as Array<{ encrypted_key: string; iv: string; auth_tag: string }>;

  const keys: string[] = [];
  for (const row of rows) {
    try {
      keys.push(
        decryptSecret(
          { encryptedKey: row.encrypted_key, iv: row.iv, authTag: row.auth_tag },
          secret,
        ),
      );
    } catch {
      // Skip undecryptable key
    }
  }
  return keys;
}

export function removeUserKey(userId: string, keyId: number): boolean {
  const db = getDb();
  const info = db
    .prepare('DELETE FROM user_api_keys WHERE id = ? AND user_id = ?')
    .run(keyId, userId);
  return Number(info.changes) > 0;
}

export function getPacificDateKey(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function getQuotaStatus(
  userId: string,
  dailyLimit = env.freeTierDailyLimit,
): { used: number; limit: number; remaining: number } {
  const dateKey = getPacificDateKey();
  const db = getDb();
  const row = db
    .prepare('SELECT used_count FROM user_quota WHERE user_id = ? AND date_key = ?')
    .get(userId, dateKey) as { used_count: number } | undefined;

  const used = row?.used_count ?? 0;
  if (dailyLimit <= 0) {
    return { used, limit: 0, remaining: Infinity };
  }
  return {
    used,
    limit: dailyLimit,
    remaining: Math.max(0, dailyLimit - used),
  };
}

export function checkQuota(
  userId: string,
  dailyLimit = env.freeTierDailyLimit,
  hasOwnKeys = false,
): boolean {
  if (hasOwnKeys || dailyLimit <= 0) return true;
  return getQuotaStatus(userId, dailyLimit).remaining > 0;
}

export function incrementQuota(userId: string): void {
  const dateKey = getPacificDateKey();
  const db = getDb();
  db.prepare(`
    INSERT INTO user_quota (user_id, date_key, used_count)
    VALUES (?, ?, 1)
    ON CONFLICT(user_id, date_key) DO UPDATE SET
      used_count = user_quota.used_count + 1
  `).run(userId, dateKey);
}

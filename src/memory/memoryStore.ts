import { getDb } from './db.js';

export function getUserMemory(userId: string): Record<string, string> {
  const db = getDb();
  const rows = db
    .prepare('SELECT key, value FROM user_memory WHERE user_id = ? ORDER BY key ASC')
    .all(userId) as Array<{ key: string; value: string }>;

  const result: Record<string, string> = {};
  for (const row of rows) {
    result[row.key] = row.value;
  }
  return result;
}

export function setUserMemoryKey(userId: string, key: string, value: string): void {
  const db = getDb();
  const cleanKey = key.trim().slice(0, 64);
  const cleanVal = value.trim().slice(0, 1000);
  if (!cleanKey) throw new Error('Key không được để trống.');

  db.prepare(`
    INSERT INTO user_memory (user_id, key, value, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `).run(userId, cleanKey, cleanVal, Date.now());
}

export function deleteUserMemoryKey(userId: string, key: string): boolean {
  const db = getDb();
  const info = db
    .prepare('DELETE FROM user_memory WHERE user_id = ? AND key = ?')
    .run(userId, key.trim());
  return Number(info.changes) > 0;
}

export function clearUserMemory(userId: string): number {
  const db = getDb();
  const info = db.prepare('DELETE FROM user_memory WHERE user_id = ?').run(userId);
  return Number(info.changes);
}

export function getChannelMemory(channelId: string): string {
  const db = getDb();
  const row = db
    .prepare('SELECT content FROM channel_memory WHERE channel_id = ?')
    .get(channelId) as { content: string } | undefined;
  return row?.content ?? '';
}

export function setChannelMemory(channelId: string, content: string): void {
  const db = getDb();
  const trimmed = content.trim().slice(0, 3000);
  if (!trimmed) {
    db.prepare('DELETE FROM channel_memory WHERE channel_id = ?').run(channelId);
    return;
  }
  db.prepare(`
    INSERT INTO channel_memory (channel_id, content, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      content = excluded.content,
      updated_at = excluded.updated_at
  `).run(channelId, trimmed, Date.now());
}

export function getGuildMemory(guildId: string): string {
  const db = getDb();
  const row = db
    .prepare('SELECT content FROM guild_memory WHERE guild_id = ?')
    .get(guildId) as { content: string } | undefined;
  return row?.content ?? '';
}

export function setGuildMemory(guildId: string, content: string): void {
  const db = getDb();
  const trimmed = content.trim().slice(0, 3000);
  if (!trimmed) {
    db.prepare('DELETE FROM guild_memory WHERE guild_id = ?').run(guildId);
    return;
  }
  db.prepare(`
    INSERT INTO guild_memory (guild_id, content, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(guild_id) DO UPDATE SET
      content = excluded.content,
      updated_at = excluded.updated_at
  `).run(guildId, trimmed, Date.now());
}

export function forgetAllUserData(userId: string): Record<string, number> {
  const db = getDb();
  const counts: Record<string, number> = {};

  db.exec('BEGIN IMMEDIATE');
  try {
    counts.user_memory = Number(db.prepare('DELETE FROM user_memory WHERE user_id = ?').run(userId).changes);
    counts.message_bank = Number(db.prepare('DELETE FROM message_bank WHERE user_id = ?').run(userId).changes);
    counts.affection_bond = Number(db.prepare('DELETE FROM affection_bond WHERE user_id = ?').run(userId).changes);
    counts.reminders = Number(db.prepare('DELETE FROM reminders WHERE user_id = ?').run(userId).changes);
    counts.user_api_keys = Number(db.prepare('DELETE FROM user_api_keys WHERE user_id = ?').run(userId).changes);
    counts.user_quota = Number(db.prepare('DELETE FROM user_quota WHERE user_id = ?').run(userId).changes);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return counts;
}

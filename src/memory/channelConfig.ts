import { getDb } from './db.js';

export interface ClearCheckpoint {
  clearBeforeTs: number;
  clearBeforeMsgId: string | null;
}

interface ChannelRow {
  channel_id: string;
  guild_id: string | null;
  is_active: number;
  is_ignored: number;
  clear_before_ts: number;
  clear_before_msg_id: string | null;
}

function ensureChannelRow(channelId: string, guildId: string | null): void {
  const db = getDb();
  const now = Date.now();
  db.prepare(`
    INSERT INTO channel_configs (channel_id, guild_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      guild_id = COALESCE(excluded.guild_id, channel_configs.guild_id)
  `).run(channelId, guildId, now);
}

export function isActiveChannel(channelId: string): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT is_active FROM channel_configs WHERE channel_id = ?')
    .get(channelId) as { is_active: number } | undefined;
  return row?.is_active === 1;
}

export function setActiveChannel(
  channelId: string,
  guildId: string | null,
  active: boolean,
): void {
  const db = getDb();
  ensureChannelRow(channelId, guildId);
  db.prepare(
    'UPDATE channel_configs SET is_active = ?, updated_at = ? WHERE channel_id = ?',
  ).run(active ? 1 : 0, Date.now(), channelId);
}

export function listActiveChannels(guildId?: string): string[] {
  const db = getDb();
  const rows = (
    guildId
      ? db
          .prepare('SELECT channel_id FROM channel_configs WHERE is_active = 1 AND guild_id = ?')
          .all(guildId)
      : db.prepare('SELECT channel_id FROM channel_configs WHERE is_active = 1').all()
  ) as Array<{ channel_id: string }>;
  return rows.map((r) => r.channel_id);
}

export function isIgnoredChannel(channelId: string): boolean {
  const db = getDb();
  const row = db
    .prepare('SELECT is_ignored FROM channel_configs WHERE channel_id = ?')
    .get(channelId) as { is_ignored: number } | undefined;
  return row?.is_ignored === 1;
}

export function setIgnoredChannel(
  channelId: string,
  guildId: string | null,
  ignored: boolean,
): void {
  const db = getDb();
  ensureChannelRow(channelId, guildId);
  db.prepare(
    'UPDATE channel_configs SET is_ignored = ?, updated_at = ? WHERE channel_id = ?',
  ).run(ignored ? 1 : 0, Date.now(), channelId);
}

export function replaceGuildIgnoredChannels(guildId: string, channelIds: string[]): void {
  const db = getDb();
  const now = Date.now();
  const uniqueIds = Array.from(new Set(channelIds.filter(Boolean)));

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      'UPDATE channel_configs SET is_ignored = 0, updated_at = ? WHERE guild_id = ? AND is_ignored = 1',
    ).run(now, guildId);

    const upsert = db.prepare(`
      INSERT INTO channel_configs (channel_id, guild_id, is_ignored, updated_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(channel_id) DO UPDATE SET
        guild_id = excluded.guild_id,
        is_ignored = 1,
        updated_at = excluded.updated_at
    `);
    for (const cid of uniqueIds) {
      upsert.run(cid, guildId, now);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function listIgnoredChannels(guildId?: string): string[] {
  const db = getDb();
  const rows = (
    guildId
      ? db
          .prepare('SELECT channel_id FROM channel_configs WHERE is_ignored = 1 AND guild_id = ?')
          .all(guildId)
      : db.prepare('SELECT channel_id FROM channel_configs WHERE is_ignored = 1').all()
  ) as Array<{ channel_id: string }>;
  return rows.map((r) => r.channel_id);
}

export function getClearCheckpoint(channelId: string): ClearCheckpoint {
  const db = getDb();
  const row = db
    .prepare('SELECT clear_before_ts, clear_before_msg_id FROM channel_configs WHERE channel_id = ?')
    .get(channelId) as Pick<ChannelRow, 'clear_before_ts' | 'clear_before_msg_id'> | undefined;
  return {
    clearBeforeTs: row?.clear_before_ts ?? 0,
    clearBeforeMsgId: row?.clear_before_msg_id ?? null,
  };
}

export function setClearCheckpoint(
  channelId: string,
  guildId: string | null,
  ts: number,
  msgId: string | null,
): void {
  const db = getDb();
  ensureChannelRow(channelId, guildId);
  db.prepare(
    'UPDATE channel_configs SET clear_before_ts = ?, clear_before_msg_id = ?, updated_at = ? WHERE channel_id = ?',
  ).run(ts, msgId, Date.now(), channelId);
}

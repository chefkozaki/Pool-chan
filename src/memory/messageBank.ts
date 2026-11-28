import { MAX_HISTORY_PER_USER } from '../config/constants.js';
import { getDb } from './db.js';

export interface SaveMessageInput {
  messageId?: string | null;
  userId: string;
  channelId: string;
  guildId?: string | null;
  authorName: string;
  content: string;
  isBot?: boolean;
  createdAt?: number;
}

export interface StoredMessage {
  id: number;
  messageId: string | null;
  userId: string;
  channelId: string;
  guildId: string | null;
  authorName: string;
  content: string;
  isBot: boolean;
  createdAt: number;
}

export function sanitizeFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter((t) => t.length > 0)
    .slice(0, 8);

  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' ');
}

export function saveMessage(input: SaveMessageInput): void {
  const text = input.content.trim();
  if (!text) return;

  const db = getDb();
  const createdAt = input.createdAt ?? Date.now();
  const cleanText = text.slice(0, 4000);

  db.prepare(`
    INSERT INTO message_bank (message_id, user_id, channel_id, guild_id, author_name, content, is_bot, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(message_id) DO UPDATE SET
      content = excluded.content,
      author_name = excluded.author_name
  `).run(
    input.messageId ?? null,
    input.userId,
    input.channelId,
    input.guildId ?? null,
    input.authorName.slice(0, 100),
    cleanText,
    input.isBot ? 1 : 0,
    createdAt,
  );

  // Prune old rows per user beyond MAX_HISTORY_PER_USER
  db.prepare(`
    DELETE FROM message_bank
    WHERE user_id = ? AND id NOT IN (
      SELECT id FROM message_bank
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    )
  `).run(input.userId, input.userId, MAX_HISTORY_PER_USER);
}

export interface SearchMessagesOptions {
  userId?: string;
  channelId?: string;
  limit?: number;
}

export function searchMessages(
  rawQuery: string,
  options: SearchMessagesOptions = {},
): StoredMessage[] {
  const ftsQuery = sanitizeFtsQuery(rawQuery);
  if (!ftsQuery) return [];

  const db = getDb();
  const limit = Math.max(1, Math.min(20, options.limit ?? 8));

  const conditions = ['message_bank_fts MATCH ?'];
  const params: Array<string | number> = [ftsQuery];

  if (options.userId) {
    conditions.push('mb.user_id = ?');
    params.push(options.userId);
  }
  if (options.channelId) {
    conditions.push('mb.channel_id = ?');
    params.push(options.channelId);
  }
  params.push(limit);

  const sql = `
    SELECT mb.id, mb.message_id, mb.user_id, mb.channel_id, mb.guild_id,
           mb.author_name, mb.content, mb.is_bot, mb.created_at
    FROM message_bank_fts fts
    JOIN message_bank mb ON mb.id = fts.rowid
    WHERE ${conditions.join(' AND ')}
    ORDER BY bm25(message_bank_fts), mb.created_at DESC
    LIMIT ?
  `;

  const rows = db.prepare(sql).all(...params) as Array<{
    id: number;
    message_id: string | null;
    user_id: string;
    channel_id: string;
    guild_id: string | null;
    author_name: string;
    content: string;
    is_bot: number;
    created_at: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    messageId: r.message_id,
    userId: r.user_id,
    channelId: r.channel_id,
    guildId: r.guild_id,
    authorName: r.author_name,
    content: r.content,
    isBot: r.is_bot === 1,
    createdAt: r.created_at,
  }));
}

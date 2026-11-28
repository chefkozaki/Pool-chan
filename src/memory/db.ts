import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function initDatabase(dbPath = 'data/poolchan.db'): DatabaseSync {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }

  if (dbPath !== ':memory:') {
    const dir = path.dirname(path.resolve(dbPath));
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS channel_configs (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 0,
      is_ignored INTEGER NOT NULL DEFAULT 0,
      clear_before_ts INTEGER NOT NULL DEFAULT 0,
      clear_before_msg_id TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_channel_configs_guild
      ON channel_configs(guild_id);

    CREATE TABLE IF NOT EXISTS user_memory (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, key)
    );

    CREATE TABLE IF NOT EXISTS channel_memory (
      channel_id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS guild_memory (
      guild_id TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id TEXT UNIQUE,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      guild_id TEXT,
      author_name TEXT NOT NULL,
      content TEXT NOT NULL,
      is_bot INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_message_bank_user_created
      ON message_bank(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_message_bank_channel_created
      ON message_bank(channel_id, created_at);

    CREATE VIRTUAL TABLE IF NOT EXISTS message_bank_fts USING fts5(
      content,
      author_name,
      content='message_bank',
      content_rowid='id'
    );

    CREATE TRIGGER IF NOT EXISTS message_bank_ai AFTER INSERT ON message_bank BEGIN
      INSERT INTO message_bank_fts(rowid, content, author_name)
      VALUES (new.id, new.content, new.author_name);
    END;

    CREATE TRIGGER IF NOT EXISTS message_bank_ad AFTER DELETE ON message_bank BEGIN
      INSERT INTO message_bank_fts(message_bank_fts, rowid, content, author_name)
      VALUES ('delete', old.id, old.content, old.author_name);
    END;

    CREATE TRIGGER IF NOT EXISTS message_bank_au AFTER UPDATE ON message_bank BEGIN
      INSERT INTO message_bank_fts(message_bank_fts, rowid, content, author_name)
      VALUES ('delete', old.id, old.content, old.author_name);
      INSERT INTO message_bank_fts(rowid, content, author_name)
      VALUES (new.id, new.content, new.author_name);
    END;

    CREATE TABLE IF NOT EXISTS affection_mood (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      state_json TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS affection_bond (
      user_id TEXT PRIMARY KEY,
      bond REAL NOT NULL DEFAULT 0,
      daily_tag_gain REAL NOT NULL DEFAULT 0,
      daily_tag_date TEXT,
      last_neg_tag_at INTEGER NOT NULL DEFAULT 0,
      last_interaction_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      guild_id TEXT,
      message TEXT NOT NULL,
      run_at INTEGER NOT NULL,
      interval_sec INTEGER,
      status TEXT NOT NULL DEFAULT 'pending',
      retries INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_reminders_due
      ON reminders(status, run_at);

    CREATE TABLE IF NOT EXISTS todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_todos_channel
      ON todos(channel_id, done);

    CREATE TABLE IF NOT EXISTS user_api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      iv TEXT NOT NULL,
      auth_tag TEXT NOT NULL,
      label TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_user_api_keys_user
      ON user_api_keys(user_id);

    CREATE TABLE IF NOT EXISTS user_quota (
      user_id TEXT NOT NULL,
      date_key TEXT NOT NULL,
      used_count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, date_key)
    );
  `);

  dbInstance = db;
  return db;
}

export function getDb(): DatabaseSync {
  if (!dbInstance) {
    throw new Error('Database has not been initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

import type { Client } from 'discord.js';
import { SCHEDULER_MAX_RETRIES, SCHEDULER_POLL_MS } from '../config/constants.js';
import { getDb } from '../memory/db.js';
import { logger } from '../utils/logger.js';

export interface ReminderRow {
  id: number;
  user_id: string;
  channel_id: string;
  guild_id: string | null;
  message: string;
  run_at: number;
  interval_sec: number | null;
  status: string;
  retries: number;
}

export class SchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(private readonly client: Client) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, SCHEDULER_POLL_MS);
    this.timer.unref?.();
    logger.info('SchedulerService started');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now = Date.now()): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const db = getDb();
      const due = db
        .prepare(`
          SELECT id, user_id, channel_id, guild_id, message, run_at, interval_sec, status, retries
          FROM reminders
          WHERE status = 'pending' AND run_at <= ?
          ORDER BY run_at ASC
          LIMIT 10
        `)
        .all(now) as unknown as ReminderRow[];

      for (const row of due) {
        await this.deliverReminder(row, now);
      }
    } catch (err) {
      logger.error({ err }, 'Scheduler tick failed');
    } finally {
      this.polling = false;
    }
  }

  private async deliverReminder(row: ReminderRow, now: number): Promise<void> {
    const db = getDb();
    try {
      const channel = await this.client.channels.fetch(row.channel_id);
      if (!channel || !channel.isTextBased() || !('send' in channel)) {
        throw new Error(`Channel ${row.channel_id} not sendable`);
      }

      await channel.send({
        content: `⏰ <@${row.user_id}> Nhắc nhẹ nè, đừng có quên đấy: **${row.message}**`,
        allowedMentions: { users: [row.user_id] },
      });

      if (row.interval_sec && row.interval_sec > 0) {
        const nextRun = now + row.interval_sec * 1000;
        db.prepare('UPDATE reminders SET run_at = ?, retries = 0 WHERE id = ?').run(nextRun, row.id);
      } else {
        db.prepare("UPDATE reminders SET status = 'done' WHERE id = ?").run(row.id);
      }
    } catch (err) {
      const nextRetries = row.retries + 1;
      if (nextRetries >= SCHEDULER_MAX_RETRIES) {
        db.prepare("UPDATE reminders SET status = 'failed', retries = ? WHERE id = ?").run(
          nextRetries,
          row.id,
        );
      } else {
        // Exponential backoff before retry
        const retryAt = now + nextRetries * 30_000;
        db.prepare('UPDATE reminders SET retries = ?, run_at = ? WHERE id = ?').run(
          nextRetries,
          retryAt,
          row.id,
        );
      }
      logger.warn({ err, reminderId: row.id }, 'Failed to deliver reminder');
    }
  }
}

export function listUserReminders(userId: string): ReminderRow[] {
  const db = getDb();
  return db
    .prepare(`
      SELECT id, user_id, channel_id, guild_id, message, run_at, interval_sec, status, retries
      FROM reminders
      WHERE user_id = ? AND status = 'pending'
      ORDER BY run_at ASC
      LIMIT 25
    `)
    .all(userId) as unknown as ReminderRow[];
}

export function cancelUserReminder(userId: string, id: number): boolean {
  const db = getDb();
  const info = db
    .prepare("UPDATE reminders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'")
    .run(id, userId);
  return Number(info.changes) > 0;
}

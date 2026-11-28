import { z } from 'zod';
import { getDb } from '../../memory/db.js';
import type { ToolRegistry } from '../registry.js';

const createReminderSchema = z.object({
  message: z.string().min(1).max(500),
  delay_minutes: z.number().min(0.2).max(43200).optional(),
  run_at_iso: z.string().optional(),
  interval_minutes: z.number().min(1).max(43200).optional(),
});

const cancelReminderSchema = z.object({
  id: z.number().int().positive(),
});

export function registerSchedulerTools(registry: ToolRegistry): void {
  registry.register({
    name: 'create_reminder',
    description: 'Tạo nhắc lịch gửi tin nhắn cho người dùng trong kênh hiện tại (một lần hoặc lặp lại).',
    group: 'scheduler',
    schema: createReminderSchema,
    parameters: {
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Nội dung cần nhắc' },
        delay_minutes: { type: 'number', description: 'Sau bao nhiêu phút sẽ nhắc (vd: 15)' },
        run_at_iso: { type: 'string', description: 'Hoặc mốc thời gian ISO UTC (vd: 2026-11-28T12:00:00Z)' },
        interval_minutes: { type: 'number', description: 'Nếu lặp lại, chu kỳ theo phút' },
      },
      required: ['message'],
    },
    execute: async (args, ctx) => {
      let runAtMs: number;
      if (args.delay_minutes !== undefined) {
        runAtMs = Date.now() + Math.round(args.delay_minutes * 60_000);
      } else if (args.run_at_iso) {
        const parsed = Date.parse(args.run_at_iso);
        if (!Number.isFinite(parsed)) {
          return JSON.stringify({ error: 'run_at_iso không hợp lệ.' });
        }
        runAtMs = parsed;
      } else {
        return JSON.stringify({ error: 'Cần cung cấp delay_minutes hoặc run_at_iso.' });
      }

      if (runAtMs <= Date.now() + 5000) {
        return JSON.stringify({ error: 'Thời điểm nhắc phải ở tương lai.' });
      }

      const intervalSec = args.interval_minutes
        ? Math.round(args.interval_minutes * 60)
        : null;

      const db = getDb();
      const info = db
        .prepare(`
          INSERT INTO reminders (user_id, channel_id, guild_id, message, run_at, interval_sec, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
        `)
        .run(
          ctx.userId,
          ctx.channelId,
          ctx.guildId,
          args.message.trim(),
          runAtMs,
          intervalSec,
          Date.now(),
        );

      return JSON.stringify({
        created: true,
        id: Number(info.lastInsertRowid),
        runAtUnix: Math.floor(runAtMs / 1000),
        intervalSec,
      });
    },
  });

  registry.register({
    name: 'list_reminders',
    description: 'Liệt kê các nhắc lịch đang chờ của người dùng hiện tại.',
    group: 'scheduler',
    schema: z.object({}),
    parameters: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const db = getDb();
      const rows = db
        .prepare(`
          SELECT id, channel_id, message, run_at, interval_sec
          FROM reminders
          WHERE user_id = ? AND status = 'pending'
          ORDER BY run_at ASC
          LIMIT 20
        `)
        .all(ctx.userId) as Array<{
        id: number;
        channel_id: string;
        message: string;
        run_at: number;
        interval_sec: number | null;
      }>;

      return JSON.stringify({
        reminders: rows.map((r) => ({
          id: r.id,
          channelId: r.channel_id,
          message: r.message,
          runAtUnix: Math.floor(r.run_at / 1000),
          intervalMin: r.interval_sec ? Math.round(r.interval_sec / 60) : null,
        })),
      });
    },
  });

  registry.register({
    name: 'cancel_reminder',
    description: 'Hủy một nhắc lịch đang chờ theo ID.',
    group: 'scheduler',
    schema: cancelReminderSchema,
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'ID nhắc lịch' },
      },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const db = getDb();
      const info = db
        .prepare("UPDATE reminders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'pending'")
        .run(args.id, ctx.userId);
      return JSON.stringify({ cancelled: Number(info.changes) > 0, id: args.id });
    },
  });
}

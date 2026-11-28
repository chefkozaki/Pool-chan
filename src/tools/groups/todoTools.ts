import { z } from 'zod';
import { getDb } from '../../memory/db.js';
import type { ToolRegistry } from '../registry.js';

const todoAddSchema = z.object({
  text: z.string().min(1).max(300),
});

const todoIdSchema = z.object({
  id: z.number().int().positive(),
});

export function registerTodoTools(registry: ToolRegistry): void {
  registry.register({
    name: 'todo_add',
    description: 'Thêm một việc cần làm vào danh sách Todo của kênh hiện tại.',
    group: 'todo',
    schema: todoAddSchema,
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Nội dung công việc' },
      },
      required: ['text'],
    },
    execute: async (args, ctx) => {
      const db = getDb();
      const info = db
        .prepare('INSERT INTO todos (channel_id, text, done, created_by, created_at) VALUES (?, ?, 0, ?, ?)')
        .run(ctx.channelId, args.text.trim(), ctx.userId, Date.now());
      return JSON.stringify({ added: true, id: Number(info.lastInsertRowid), text: args.text.trim() });
    },
  });

  registry.register({
    name: 'todo_list',
    description: 'Xem danh sách Todo của kênh hiện tại.',
    group: 'todo',
    schema: z.object({}),
    parameters: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const db = getDb();
      const rows = db
        .prepare('SELECT id, text, done FROM todos WHERE channel_id = ? ORDER BY id ASC LIMIT 50')
        .all(ctx.channelId) as Array<{ id: number; text: string; done: number }>;
      return JSON.stringify({
        items: rows.map((r) => ({ id: r.id, text: r.text, done: r.done === 1 })),
      });
    },
  });

  registry.register({
    name: 'todo_toggle',
    description: 'Đổi trạng thái hoàn thành/chưa xong của một mục Todo theo ID.',
    group: 'todo',
    schema: todoIdSchema,
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const db = getDb();
      const info = db
        .prepare('UPDATE todos SET done = CASE WHEN done = 1 THEN 0 ELSE 1 END WHERE id = ? AND channel_id = ?')
        .run(args.id, ctx.channelId);
      return JSON.stringify({ updated: Number(info.changes) > 0, id: args.id });
    },
  });

  registry.register({
    name: 'todo_remove',
    description: 'Xóa một mục Todo theo ID.',
    group: 'todo',
    schema: todoIdSchema,
    parameters: {
      type: 'object',
      properties: { id: { type: 'integer' } },
      required: ['id'],
    },
    execute: async (args, ctx) => {
      const db = getDb();
      const info = db
        .prepare('DELETE FROM todos WHERE id = ? AND channel_id = ?')
        .run(args.id, ctx.channelId);
      return JSON.stringify({ deleted: Number(info.changes) > 0, id: args.id });
    },
  });

  registry.register({
    name: 'todo_clear',
    description: 'Xóa toàn bộ các mục Todo đã hoàn thành trong kênh hiện tại.',
    group: 'todo',
    schema: z.object({}),
    parameters: { type: 'object', properties: {} },
    execute: async (_args, ctx) => {
      const db = getDb();
      const info = db
        .prepare('DELETE FROM todos WHERE channel_id = ? AND done = 1')
        .run(ctx.channelId);
      return JSON.stringify({ clearedDoneCount: Number(info.changes) });
    },
  });
}

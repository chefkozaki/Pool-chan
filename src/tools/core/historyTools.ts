import { z } from 'zod';
import { getClearCheckpoint } from '../../memory/channelConfig.js';
import { searchMessages } from '../../memory/messageBank.js';
import type { ToolRegistry } from '../registry.js';

const loadMoreHistorySchema = z.object({
  limit: z.number().int().min(5).max(50).default(25),
});

const searchPastSchema = z.object({
  query: z.string().min(1).max(150),
  scope: z.enum(['channel', 'user', 'all']).default('channel'),
  limit: z.number().int().min(1).max(15).default(6),
});

export function registerHistoryTools(registry: ToolRegistry): void {
  registry.register({
    name: 'load_more_history',
    description: 'Đọc thêm các tin nhắn cũ hơn gần đây trong kênh Discord hiện tại.',
    group: 'core',
    schema: loadMoreHistorySchema,
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: 'Số tin nhắn muốn lấy (5-50)' },
      },
    },
    execute: async (args, ctx) => {
      const msg = ctx.message;
      if (!msg) {
        return JSON.stringify({ error: 'Không có ngữ cảnh kênh Discord.' });
      }
      const checkpoint = getClearCheckpoint(ctx.channelId);
      const fetched = await msg.channel.messages.fetch({
        limit: args.limit,
        before: msg.id,
      });
      const items = Array.from(fetched.values())
        .filter((m) => m.createdTimestamp > checkpoint.clearBeforeTs)
        .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
        .map((m) => ({
          author: m.member?.displayName ?? m.author.displayName ?? m.author.username,
          isBot: m.author.id === ctx.client?.user?.id,
          time: m.createdAt.toISOString(),
          content: m.content.slice(0, 600),
          attachments: m.attachments.map((a) => a.name),
        }));
      return JSON.stringify({ count: items.length, messages: items });
    },
  });

  registry.register({
    name: 'search_past_messages',
    description: 'Tìm kiếm các tin nhắn cũ đã lưu trong lịch sử dài hạn (SQLite FTS5).',
    group: 'core',
    schema: searchPastSchema,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Từ khóa cần tìm' },
        scope: { type: 'string', enum: ['channel', 'user', 'all'] },
        limit: { type: 'integer', description: 'Số kết quả tối đa (1-15)' },
      },
      required: ['query'],
    },
    execute: async (args, ctx) => {
      const results = searchMessages(args.query, {
        channelId: args.scope === 'channel' ? ctx.channelId : undefined,
        userId: args.scope === 'user' ? ctx.userId : undefined,
        limit: args.limit,
      });
      return JSON.stringify({
        count: results.length,
        results: results.map((r) => ({
          author: r.authorName,
          content: r.content.slice(0, 500),
          at: new Date(r.createdAt).toISOString(),
        })),
      });
    },
  });
}

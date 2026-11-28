import { z } from 'zod';
import {
  deleteUserMemoryKey,
  getChannelMemory,
  getGuildMemory,
  getUserMemory,
  setChannelMemory,
  setGuildMemory,
  setUserMemoryKey,
} from '../../memory/memoryStore.js';
import type { ToolRegistry } from '../registry.js';

const userMemorySchema = z.object({
  action: z.enum(['list', 'add', 'update', 'delete']),
  key: z.string().max(64).optional(),
  value: z.string().max(1000).optional(),
});

const scopedMemorySchema = z.object({
  action: z.enum(['get', 'set']),
  content: z.string().max(3000).optional(),
});

export function registerMemoryTools(registry: ToolRegistry): void {
  registry.register({
    name: 'user_memory',
    description:
      'Đọc hoặc cập nhật bộ nhớ dài hạn của người dùng hiện tại (tên gọi, sở thích, múi giờ, ghi chú cá nhân).',
    group: 'core',
    schema: userMemorySchema,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'add', 'update', 'delete'] },
        key: { type: 'string', description: 'Tên khóa (vd: nickname, timezone, hobby)' },
        value: { type: 'string', description: 'Giá trị cần lưu khi action là add/update' },
      },
      required: ['action'],
    },
    execute: async (args, ctx) => {
      if (args.action === 'list') {
        return JSON.stringify({ memory: getUserMemory(ctx.userId) });
      }
      if (!args.key?.trim()) {
        return JSON.stringify({ error: 'Thiếu key.' });
      }
      if (args.action === 'delete') {
        const deleted = deleteUserMemoryKey(ctx.userId, args.key);
        return JSON.stringify({ deleted, key: args.key });
      }
      if (!args.value?.trim()) {
        return JSON.stringify({ error: 'Thiếu value để lưu.' });
      }
      setUserMemoryKey(ctx.userId, args.key, args.value);
      return JSON.stringify({ saved: true, key: args.key, value: args.value });
    },
  });

  registry.register({
    name: 'channel_memory',
    description: 'Đọc hoặc cập nhật ghi chú dài hạn riêng cho kênh Discord hiện tại.',
    group: 'core',
    schema: scopedMemorySchema,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'] },
        content: { type: 'string', description: 'Nội dung ghi chú mới cho kênh' },
      },
      required: ['action'],
    },
    execute: async (args, ctx) => {
      if (args.action === 'get') {
        return JSON.stringify({ content: getChannelMemory(ctx.channelId) });
      }
      setChannelMemory(ctx.channelId, args.content ?? '');
      return JSON.stringify({ saved: true });
    },
  });

  registry.register({
    name: 'guild_memory',
    description: 'Đọc hoặc cập nhật ghi chú dài hạn chung của server Discord hiện tại.',
    group: 'core',
    schema: scopedMemorySchema,
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['get', 'set'] },
        content: { type: 'string', description: 'Nội dung ghi chú mới cho server' },
      },
      required: ['action'],
    },
    execute: async (args, ctx) => {
      if (!ctx.guildId) {
        return JSON.stringify({ error: 'Không có server (đang ở DM).' });
      }
      if (args.action === 'get') {
        return JSON.stringify({ content: getGuildMemory(ctx.guildId) });
      }
      setGuildMemory(ctx.guildId, args.content ?? '');
      return JSON.stringify({ saved: true });
    },
  });
}

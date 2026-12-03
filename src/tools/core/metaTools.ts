import { z } from 'zod';
import type { ToolRegistry } from '../registry.js';
import { AVAILABLE_TOOL_GROUPS, TOOL_GROUP_DESCRIPTIONS } from '../toolGroups.js';

const loadToolsSchema = z.object({
  groups: z.array(z.enum(AVAILABLE_TOOL_GROUPS)).min(1),
});

const escalateThinkingSchema = z.object({
  level: z.enum(['medium', 'high']),
  reason: z.string().max(200).optional(),
});

export function registerMetaTools(registry: ToolRegistry): void {
  const desc = Object.entries(TOOL_GROUP_DESCRIPTIONS)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' | ');

  registry.register({
    name: 'load_tools',
    description: `Nạp nhóm công cụ mở rộng cho kênh hiện tại (hết hạn sau 5 tin nhắn). Các nhóm: ${desc}`,
    group: 'core',
    schema: loadToolsSchema,
    parameters: {
      type: 'object',
      properties: {
        groups: {
          type: 'array',
          items: { type: 'string', enum: [...AVAILABLE_TOOL_GROUPS] },
          description: 'Tên nhóm cần nạp',
        },
      },
      required: ['groups'],
    },
    execute: async (args, ctx) => {
      const loaded: string[] = [];
      for (const g of args.groups) {
        if (ctx.toolGroups.loadGroup(ctx.channelId, g)) {
          loaded.push(g);
        }
      }
      return JSON.stringify({
        loaded,
        activeGroups: ctx.toolGroups.getLoadedGroups(ctx.channelId),
      });
    },
  });

  registry.register({
    name: 'unload_tools',
    description: 'Gỡ bỏ nhóm công cụ mở rộng khỏi kênh hiện tại.',
    group: 'core',
    schema: loadToolsSchema,
    parameters: {
      type: 'object',
      properties: {
        groups: {
          type: 'array',
          items: { type: 'string', enum: [...AVAILABLE_TOOL_GROUPS] },
        },
      },
      required: ['groups'],
    },
    execute: async (args, ctx) => {
      const unloaded: string[] = [];
      for (const g of args.groups) {
        if (ctx.toolGroups.unloadGroup(ctx.channelId, g)) {
          unloaded.push(g);
        }
      }
      return JSON.stringify({
        unloaded,
        activeGroups: ctx.toolGroups.getLoadedGroups(ctx.channelId),
      });
    },
  });

  registry.register({
    name: 'escalate_thinking',
    description:
      'Nâng mức suy nghĩ (thinking level) lên medium hoặc high cho lượt trả lời hiện tại khi gặp bài toán khó, lập trình phức tạp, debug sâu hoặc suy luận nhiều bước.',
    group: 'core',
    schema: escalateThinkingSchema,
    parameters: {
      type: 'object',
      properties: {
        level: {
          type: 'string',
          enum: ['medium', 'high'],
          description: 'Mức thinking cần nâng cấp (medium hoặc high)',
        },
        reason: {
          type: 'string',
          description: 'Lý do ngắn gọn cần suy nghĩ sâu hơn',
        },
      },
      required: ['level'],
    },
    execute: async (args) => {
      return JSON.stringify({
        escalated: true,
        requestedLevel: args.level,
        reason: args.reason ?? null,
      });
    },
  });
}

import type { Client, Message } from 'discord.js';
import { z } from 'zod';
import type { AIToolDeclaration, AIToolParameterSchema } from '../ai/provider.js';
import { logger } from '../utils/logger.js';
import type { ToolGroupManager, ToolGroupName } from './toolGroups.js';

export interface ToolContext {
  userId: string;
  userName: string;
  channelId: string;
  guildId: string | null;
  client?: Client;
  message?: Message;
  toolGroups: ToolGroupManager;
}

export interface RegisteredTool<T extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  group: 'core' | ToolGroupName;
  schema: T;
  parameters: AIToolParameterSchema;
  execute: (args: z.infer<T>, ctx: ToolContext) => Promise<string>;
}

export class ToolRegistry {
  private readonly tools = new Map<string, RegisteredTool>();

  register<T extends z.ZodTypeAny>(tool: RegisteredTool<T>): void {
    this.tools.set(tool.name, tool as unknown as RegisteredTool);
  }

  getDeclarationsForChannel(channelId: string, toolGroups: ToolGroupManager): AIToolDeclaration[] {
    const activeGroups = new Set<string>(toolGroups.getLoadedGroups(channelId));
    const list: AIToolDeclaration[] = [];

    for (const tool of this.tools.values()) {
      if (tool.group === 'core' || activeGroups.has(tool.group)) {
        list.push({
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        });
      }
    }
    return list;
  }

  async execute(
    name: string,
    rawArgs: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) {
      return JSON.stringify({ error: `Tool '${name}' không tồn tại.` });
    }

    if (tool.group !== 'core') {
      const loaded = ctx.toolGroups.getLoadedGroups(ctx.channelId);
      if (!loaded.includes(tool.group)) {
        return JSON.stringify({
          error: `Nhóm tool '${tool.group}' chưa được nạp. Hãy gọi load_tools(groups=['${tool.group}']) trước.`,
        });
      }
    }

    const parsed = tool.schema.safeParse(rawArgs ?? {});
    if (!parsed.success) {
      return JSON.stringify({
        error: 'Tham số tool không hợp lệ.',
        issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
    }

    try {
      return await tool.execute(parsed.data, ctx);
    } catch (err) {
      logger.warn({ err, tool: name }, 'Tool execution threw error');
      return JSON.stringify({
        error: err instanceof Error ? err.message : 'Lỗi thực thi tool.',
      });
    }
  }
}

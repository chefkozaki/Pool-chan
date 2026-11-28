import { TOOL_GROUP_TTL } from '../config/constants.js';

export const AVAILABLE_TOOL_GROUPS = ['scheduler', 'todo', 'utility'] as const;
export type ToolGroupName = (typeof AVAILABLE_TOOL_GROUPS)[number];

export const TOOL_GROUP_DESCRIPTIONS: Record<ToolGroupName, string> = {
  scheduler: 'Đặt nhắc lịch một lần hoặc định kỳ, xem và hủy nhắc lịch trong kênh.',
  todo: 'Quản lý danh sách công việc (todo list) của kênh.',
  utility: 'Tra thời tiết, xem thông tin video YouTube, tóm tắt tin nhắn kênh.',
};

export class ToolGroupManager {
  // channelId -> Map<groupName, remainingMessages>
  private readonly loaded = new Map<string, Map<ToolGroupName, number>>();

  tickChannel(channelId: string): ToolGroupName[] {
    const groups = this.loaded.get(channelId);
    if (!groups) return [];

    const expired: ToolGroupName[] = [];
    for (const [name, ttl] of groups.entries()) {
      const next = ttl - 1;
      if (next <= 0) {
        groups.delete(name);
        expired.push(name);
      } else {
        groups.set(name, next);
      }
    }
    if (groups.size === 0) {
      this.loaded.delete(channelId);
    }
    return expired;
  }

  loadGroup(channelId: string, group: string): boolean {
    if (!AVAILABLE_TOOL_GROUPS.includes(group as ToolGroupName)) {
      return false;
    }
    let groups = this.loaded.get(channelId);
    if (!groups) {
      groups = new Map();
      this.loaded.set(channelId, groups);
    }
    groups.set(group as ToolGroupName, TOOL_GROUP_TTL);
    return true;
  }

  unloadGroup(channelId: string, group: string): boolean {
    const groups = this.loaded.get(channelId);
    if (!groups) return false;
    const deleted = groups.delete(group as ToolGroupName);
    if (groups.size === 0) {
      this.loaded.delete(channelId);
    }
    return deleted;
  }

  getLoadedGroups(channelId: string): ToolGroupName[] {
    const groups = this.loaded.get(channelId);
    return groups ? Array.from(groups.keys()) : [];
  }

  clear(): void {
    this.loaded.clear();
  }
}

import { registerHistoryTools } from './core/historyTools.js';
import { registerMemoryTools } from './core/memoryTools.js';
import { registerMetaTools } from './core/metaTools.js';
import { registerWebTools } from './core/webTools.js';
import { registerSchedulerTools } from './groups/schedulerTools.js';
import { registerTodoTools } from './groups/todoTools.js';
import { registerUtilityTools } from './groups/utilityTools.js';
import { ToolRegistry } from './registry.js';

export function createToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry();
  registerMemoryTools(registry);
  registerWebTools(registry);
  registerHistoryTools(registry);
  registerMetaTools(registry);

  registerSchedulerTools(registry);
  registerTodoTools(registry);
  registerUtilityTools(registry);
  return registry;
}

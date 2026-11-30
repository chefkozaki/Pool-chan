import type { Message } from 'discord.js';
import { AffectionManager } from './affection/manager.js';
import { GroqProvider } from './ai/groqProvider.js';
import { KeyPool } from './ai/keyPool.js';
import { assertBotCredentials, env } from './config/env.js';
import { createDiscordClient } from './discord/client.js';
import { registerInteractionCreateHandler } from './discord/events/interactionCreate.js';
import { registerMessageCreateHandler } from './discord/events/messageCreate.js';
import { registerReadyHandler } from './discord/events/ready.js';
import { initContextStore } from './memory/contextStore.js';
import { closeDatabase, initDatabase } from './memory/db.js';
import { FollowupMerger } from './pipeline/followupMerger.js';
import { SchedulerService } from './services/schedulerService.js';
import { createToolRegistry } from './tools/index.js';
import { ToolGroupManager } from './tools/toolGroups.js';
import { logger } from './utils/logger.js';

async function bootstrap(): Promise<void> {
  assertBotCredentials(env);

  initDatabase(env.databasePath);
  initContextStore(env.contextFilePath);

  const affection = new AffectionManager();
  affection.load();

  const keyPool = new KeyPool(env.groqApiKeys);
  const aiProvider = new GroqProvider(keyPool, env.groqBaseUrl);
  const toolRegistry = createToolRegistry();
  const toolGroups = new ToolGroupManager();
  const merger = new FollowupMerger<Message>(env.inflightDelayMs);

  const client = createDiscordClient();
  const scheduler = new SchedulerService(client);

  registerReadyHandler(client, { affection, scheduler });
  registerMessageCreateHandler(client, merger, {
    aiProvider,
    affection,
    toolRegistry,
    toolGroups,
  });
  registerInteractionCreateHandler(client, { affection });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down Pool-chan...');
    merger.abortAll();
    scheduler.stop();
    affection.stop();
    client.destroy();
    closeDatabase();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  await client.login(env.discordToken);
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Fatal startup error');
  closeDatabase();
  process.exit(1);
});

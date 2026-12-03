import type { Message } from 'discord.js';
import { AffectionManager } from './affection/manager.js';
import { FallbackAIProvider } from './ai/compositeProvider.js';
import { GeminiProvider } from './ai/geminiProvider.js';
import { GroqProvider } from './ai/groqProvider.js';
import { KeyPool } from './ai/keyPool.js';
import type { AIProvider } from './ai/provider.js';
import { assertBotCredentials, env } from './config/env.js';
import { createDiscordClient } from './discord/client.js';
import { registerInteractionCreateHandler } from './discord/events/interactionCreate.js';
import { registerMessageCreateHandler } from './discord/events/messageCreate.js';
import { registerReadyHandler } from './discord/events/ready.js';
import { initContextStore } from './memory/contextStore.js';
import { closeDatabase, initDatabase } from './memory/db.js';
import { FollowupMerger } from './pipeline/followupMerger.js';
import { UserCooldownTracker } from './pipeline/userCooldown.js';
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

  const groqProvider =
    env.groqApiKeys.length > 0
      ? new GroqProvider(env.groqApiKeys, {
          baseUrl: env.groqBaseUrl,
          models: env.groqFallbackModels,
          maxFunctionTurns: env.maxFunctionTurns,
        })
      : null;

  let aiProvider: AIProvider;
  if (env.geminiApiKeys.length > 0) {
    const keyPool = new KeyPool(env.geminiApiKeys, {
      defaultModel: env.defaultModel,
      fallbackModels: env.fallbackModels,
      stateFile: env.stateFile,
    });
    const geminiProvider = new GeminiProvider(keyPool, {
      defaultModel: env.defaultModel,
      defaultThinkingLevel: env.thinkingLevel,
      includeThought: env.includeThought,
      defaultModel503Retries: env.defaultModel503Retries,
      unstickOn503: env.unstickOn503,
      maxFunctionTurns: env.maxFunctionTurns,
    });
    aiProvider = new FallbackAIProvider(geminiProvider, groqProvider);
  } else if (groqProvider) {
    aiProvider = groqProvider;
  } else {
    throw new Error('No AI provider keys configured.');
  }

  const toolRegistry = createToolRegistry();
  const toolGroups = new ToolGroupManager();
  const merger = new FollowupMerger<Message>(env.inflightDelayMs);
  const userCooldown = new UserCooldownTracker(env.userCooldownMs);

  const client = createDiscordClient();
  const scheduler = new SchedulerService(client);

  registerReadyHandler(client, { affection, scheduler });
  registerMessageCreateHandler(client, merger, {
    aiProvider,
    affection,
    toolRegistry,
    toolGroups,
    userCooldown,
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

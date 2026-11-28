import { type Client, Events, REST, Routes } from 'discord.js';
import type { AffectionManager } from '../../affection/manager.js';
import { env } from '../../config/env.js';
import type { SchedulerService } from '../../services/schedulerService.js';
import { logger } from '../../utils/logger.js';
import { ALL_COMMANDS } from '../commands/index.js';

export function registerReadyHandler(
  client: Client,
  deps: {
    affection: AffectionManager;
    scheduler: SchedulerService;
  },
): void {
  let started = false;

  client.once(Events.ClientReady, async (readyClient) => {
    logger.info({ tag: readyClient.user.tag, id: readyClient.user.id }, 'Pool-chan online');

    try {
      const rest = new REST().setToken(env.discordToken);
      const body = ALL_COMMANDS.map((c) => c.data.toJSON());
      await rest.put(Routes.applicationCommands(env.discordClientId), { body });
      logger.info({ count: body.length }, 'Registered global slash commands');
    } catch (err) {
      logger.error({ err }, 'Failed to register slash commands');
    }

    if (!started) {
      started = true;
      deps.affection.start();
      deps.scheduler.start();
    }
  });
}

import { type Client, Events, REST } from 'discord.js';
import type { AffectionManager } from '../../affection/manager.js';
import { env } from '../../config/env.js';
import type { SchedulerService } from '../../services/schedulerService.js';
import { logger } from '../../utils/logger.js';
import { deployCommandsToGuild, deploySlashCommands } from '../commands/deploy.js';
import { ALL_COMMANDS } from '../commands/index.js';

export function registerReadyHandler(
  client: Client,
  deps: {
    affection: AffectionManager;
    scheduler: SchedulerService;
  },
): void {
  let started = false;
  const rest = new REST().setToken(env.discordToken);
  const body = ALL_COMMANDS.map((c) => c.data.toJSON());

  client.once(Events.ClientReady, async (readyClient) => {
    logger.info({ tag: readyClient.user.tag, id: readyClient.user.id }, 'Pool-chan online');

    try {
      const result = await deploySlashCommands({
        rest,
        clientId: env.discordClientId,
        commands: body,
        scope: env.commandDeployScope,
        configuredGuildIds: env.discordGuildIds,
        cachedGuildIds: Array.from(readyClient.guilds.cache.keys()),
      });

      if (result.scope === 'global') {
        logger.info({ scope: 'global', count: body.length }, 'Registered global slash commands');
      } else {
        logger.info(
          {
            scope: 'guild',
            count: body.length,
            guildCount: result.deployedGuildIds.length,
            deployedGuildIds: result.deployedGuildIds,
            clearedGlobal: result.clearedGlobal,
          },
          'Registered guild slash commands',
        );
        if (result.failedGuildIds.length > 0) {
          logger.warn(
            {
              failedGuilds: result.failedGuildIds.map((f) => ({
                guildId: f.guildId,
                error: f.error instanceof Error ? f.error.message : String(f.error),
              })),
            },
            'Some guilds failed slash command registration',
          );
        }
      }
    } catch (err) {
      logger.error({ err }, 'Failed to register slash commands');
    }

    if (!started) {
      started = true;
      deps.affection.start();
      deps.scheduler.start();
    }
  });

  if (env.commandDeployScope === 'guild') {
    client.on(Events.GuildCreate, async (guild) => {
      if (env.discordGuildIds.length > 0 && !env.discordGuildIds.includes(guild.id)) {
        return;
      }
      try {
        await deployCommandsToGuild(rest, env.discordClientId, guild.id, body);
        logger.info({ guildId: guild.id, count: body.length }, 'Synced slash commands for new guild');
      } catch (err) {
        logger.warn({ err, guildId: guild.id }, 'Failed to sync slash commands for new guild');
      }
    });
  }
}

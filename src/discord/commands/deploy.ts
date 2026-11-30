import {
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  Routes,
} from 'discord.js';
import { logger } from '../../utils/logger.js';

export interface RestPutter {
  put(fullRoute: `/${string}`, options?: { body?: unknown }): Promise<unknown>;
}

export interface DeploySlashCommandsOptions {
  rest: RestPutter;
  clientId: string;
  commands: RESTPostAPIChatInputApplicationCommandsJSONBody[];
  scope: 'guild' | 'global';
  configuredGuildIds: string[];
  cachedGuildIds: string[];
}

export interface DeploySlashCommandsResult {
  scope: 'guild' | 'global';
  deployedGuildIds: string[];
  failedGuildIds: Array<{ guildId: string; error: unknown }>;
  clearedGlobal: boolean;
}

/**
 * Registers slash commands to a single Discord guild for instant propagation.
 */
export async function deployCommandsToGuild(
  rest: RestPutter,
  clientId: string,
  guildId: string,
  commands: RESTPostAPIChatInputApplicationCommandsJSONBody[],
): Promise<void> {
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), {
    body: commands,
  });
}

/**
 * Deploys slash commands either per-guild (instant) or globally, clearing stale
 * global commands in guild mode to prevent duplicate command entries in Discord.
 */
export async function deploySlashCommands(
  options: DeploySlashCommandsOptions,
): Promise<DeploySlashCommandsResult> {
  if (options.scope === 'global') {
    await options.rest.put(Routes.applicationCommands(options.clientId), {
      body: options.commands,
    });
    return {
      scope: 'global',
      deployedGuildIds: [],
      failedGuildIds: [],
      clearedGlobal: false,
    };
  }

  const rawTargets =
    options.configuredGuildIds.length > 0
      ? options.configuredGuildIds
      : options.cachedGuildIds;
  const targetGuildIds = Array.from(new Set(rawTargets.filter(Boolean)));

  const results = await Promise.allSettled(
    targetGuildIds.map((guildId) =>
      deployCommandsToGuild(options.rest, options.clientId, guildId, options.commands),
    ),
  );

  const deployedGuildIds: string[] = [];
  const failedGuildIds: Array<{ guildId: string; error: unknown }> = [];

  results.forEach((res, idx) => {
    const guildId = targetGuildIds[idx]!;
    if (res.status === 'fulfilled') {
      deployedGuildIds.push(guildId);
    } else {
      failedGuildIds.push({ guildId, error: res.reason });
    }
  });

  let clearedGlobal = false;
  try {
    await options.rest.put(Routes.applicationCommands(options.clientId), {
      body: [],
    });
    clearedGlobal = true;
  } catch (err) {
    logger.warn({ err }, 'Failed to clear stale global slash commands');
  }

  return {
    scope: 'guild',
    deployedGuildIds,
    failedGuildIds,
    clearedGlobal,
  };
}

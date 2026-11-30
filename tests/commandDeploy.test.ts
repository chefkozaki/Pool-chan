import assert from 'node:assert/strict';
import test from 'node:test';
import { type RESTPostAPIChatInputApplicationCommandsJSONBody, Routes } from 'discord.js';
import { loadConfig } from '../src/config/env.js';
import {
  type RestPutter,
  deployCommandsToGuild,
  deploySlashCommands,
} from '../src/discord/commands/deploy.js';

const SAMPLE_COMMANDS: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  { name: 'help', description: 'Help command' },
  { name: 'train', description: 'Train command' },
];

test('loadConfig defaults COMMAND_DEPLOY_SCOPE to guild and parses DISCORD_GUILD_IDS / DISCORD_GUILD_ID', () => {
  const defaultCfg = loadConfig({});
  assert.equal(defaultCfg.commandDeployScope, 'guild');
  assert.deepEqual(defaultCfg.discordGuildIds, []);

  const commaCfg = loadConfig({
    DISCORD_GUILD_IDS: '111, 222 , "333"',
  });
  assert.deepEqual(commaCfg.discordGuildIds, ['111', '222', '333']);

  const jsonCfg = loadConfig({
    DISCORD_GUILD_IDS: '["444", "555"]',
    COMMAND_DEPLOY_SCOPE: 'global',
  });
  assert.deepEqual(jsonCfg.discordGuildIds, ['444', '555']);
  assert.equal(jsonCfg.commandDeployScope, 'global');

  const singleFallbackCfg = loadConfig({
    DISCORD_GUILD_ID: '999',
  });
  assert.deepEqual(singleFallbackCfg.discordGuildIds, ['999']);
});

test('deploySlashCommands in guild mode deploys to configured guilds and clears global commands', async () => {
  const calls: Array<{ route: string; body: unknown }> = [];
  const mockRest: RestPutter = {
    async put(fullRoute, options) {
      calls.push({ route: fullRoute, body: options?.body });
      return [];
    },
  };

  const result = await deploySlashCommands({
    rest: mockRest,
    clientId: 'app-1',
    commands: SAMPLE_COMMANDS,
    scope: 'guild',
    configuredGuildIds: ['g-1', 'g-2', 'g-1'],
    cachedGuildIds: ['g-cached'],
  });

  assert.equal(result.scope, 'guild');
  assert.deepEqual(result.deployedGuildIds, ['g-1', 'g-2']);
  assert.equal(result.failedGuildIds.length, 0);
  assert.equal(result.clearedGlobal, true);

  assert.deepEqual(calls, [
    {
      route: Routes.applicationGuildCommands('app-1', 'g-1'),
      body: SAMPLE_COMMANDS,
    },
    {
      route: Routes.applicationGuildCommands('app-1', 'g-2'),
      body: SAMPLE_COMMANDS,
    },
    {
      route: Routes.applicationCommands('app-1'),
      body: [],
    },
  ]);
});

test('deploySlashCommands in guild mode uses deduplicated cachedGuildIds when configuredGuildIds is empty', async () => {
  const calls: Array<{ route: string; body: unknown }> = [];
  const mockRest: RestPutter = {
    async put(fullRoute, options) {
      calls.push({ route: fullRoute, body: options?.body });
      return [];
    },
  };

  const result = await deploySlashCommands({
    rest: mockRest,
    clientId: 'app-2',
    commands: SAMPLE_COMMANDS,
    scope: 'guild',
    configuredGuildIds: [],
    cachedGuildIds: ['g-a', 'g-b', 'g-a'],
  });

  assert.deepEqual(result.deployedGuildIds, ['g-a', 'g-b']);
  assert.equal(result.clearedGlobal, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[0]?.route, Routes.applicationGuildCommands('app-2', 'g-a'));
  assert.equal(calls[1]?.route, Routes.applicationGuildCommands('app-2', 'g-b'));
  assert.equal(calls[2]?.route, Routes.applicationCommands('app-2'));
});

test('deploySlashCommands in guild mode handles partial guild failures and global cleanup failure gracefully', async () => {
  const mockRest: RestPutter = {
    async put(fullRoute) {
      if (fullRoute === Routes.applicationGuildCommands('app-3', 'g-fail')) {
        throw new Error('Missing Access');
      }
      if (fullRoute === Routes.applicationCommands('app-3')) {
        throw new Error('Global clear error');
      }
      return [];
    },
  };

  const result = await deploySlashCommands({
    rest: mockRest,
    clientId: 'app-3',
    commands: SAMPLE_COMMANDS,
    scope: 'guild',
    configuredGuildIds: ['g-ok', 'g-fail'],
    cachedGuildIds: [],
  });

  assert.deepEqual(result.deployedGuildIds, ['g-ok']);
  assert.equal(result.failedGuildIds.length, 1);
  assert.equal(result.failedGuildIds[0]?.guildId, 'g-fail');
  assert.equal(result.clearedGlobal, false);
});

test('deploySlashCommands in global mode registers applicationCommands without guild calls', async () => {
  const calls: Array<{ route: string; body: unknown }> = [];
  const mockRest: RestPutter = {
    async put(fullRoute, options) {
      calls.push({ route: fullRoute, body: options?.body });
      return [];
    },
  };

  const result = await deploySlashCommands({
    rest: mockRest,
    clientId: 'app-4',
    commands: SAMPLE_COMMANDS,
    scope: 'global',
    configuredGuildIds: ['g-1'],
    cachedGuildIds: ['g-2'],
  });

  assert.equal(result.scope, 'global');
  assert.deepEqual(result.deployedGuildIds, []);
  assert.equal(result.failedGuildIds.length, 0);
  assert.equal(result.clearedGlobal, false);
  assert.deepEqual(calls, [
    {
      route: Routes.applicationCommands('app-4'),
      body: SAMPLE_COMMANDS,
    },
  ]);
});

test('deployCommandsToGuild targets single guild route', async () => {
  const calls: Array<{ route: string; body: unknown }> = [];
  const mockRest: RestPutter = {
    async put(fullRoute, options) {
      calls.push({ route: fullRoute, body: options?.body });
      return [];
    },
  };

  await deployCommandsToGuild(mockRest, 'app-5', 'guild-99', SAMPLE_COMMANDS);

  assert.deepEqual(calls, [
    {
      route: Routes.applicationGuildCommands('app-5', 'guild-99'),
      body: SAMPLE_COMMANDS,
    },
  ]);
});

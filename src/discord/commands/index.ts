import { affectionCommand } from './affection.js';
import { channelCommand } from './channel.js';
import { clearCommand } from './clear.js';
import { forgetmeCommand } from './forgetme.js';
import { helpCommand } from './help.js';
import { ignoreCommand } from './ignore.js';
import { memoryCommand } from './memory.js';
import { reminderCommand } from './reminder.js';
import { trainCommand } from './train.js';
import type { SlashCommand } from './types.js';

export const ALL_COMMANDS: SlashCommand[] = [
  helpCommand,
  channelCommand,
  ignoreCommand,
  clearCommand,
  memoryCommand,
  forgetmeCommand,
  affectionCommand,
  reminderCommand,
  trainCommand,
];

export const COMMAND_MAP = new Map<string, SlashCommand>(
  ALL_COMMANDS.map((cmd) => [cmd.data.toJSON().name, cmd]),
);

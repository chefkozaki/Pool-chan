import { type Client, Events, type Message, PermissionFlagsBits } from 'discord.js';
import { isActiveChannel, isIgnoredChannel } from '../../memory/channelConfig.js';
import {
  type ChatPipelineDeps,
  buildMediaItemsForMessage,
  handleChatTurn,
} from '../../pipeline/chatHandler.js';
import type { FollowupMerger } from '../../pipeline/followupMerger.js';
import { LRUCache } from '../../utils/concurrency.js';
import { logger } from '../../utils/logger.js';

const seenMessages = new LRUCache<string, true>(1000, 10 * 60 * 1000);

async function isReplyingToBot(message: Message, botId: string): Promise<boolean> {
  if (!message.reference?.messageId) return false;
  try {
    const ref = await message.fetchReference();
    return ref.author.id === botId;
  } catch {
    return false;
  }
}

function canSendInChannel(message: Message): boolean {
  if (!message.guild || message.channel.isDMBased()) return true;
  const me = message.guild.members.me;
  if (!me || !('permissionsFor' in message.channel)) return true;
  const perms = message.channel.permissionsFor(me);
  if (!perms) return true;
  if (message.channel.isThread()) {
    return perms.has(PermissionFlagsBits.SendMessagesInThreads);
  }
  return perms.has(PermissionFlagsBits.SendMessages);
}

export function registerMessageCreateHandler(
  client: Client,
  merger: FollowupMerger<Message>,
  deps: ChatPipelineDeps,
): void {
  client.on(Events.MessageCreate, async (message) => {
    try {
      if (message.author.bot || message.system) return;
      if (seenMessages.get(message.id)) return;
      seenMessages.set(message.id, true);

      if (isIgnoredChannel(message.channelId)) return;

      const botId = client.user?.id;
      if (!botId) return;

      const isDm = message.channel.isDMBased();
      const mentioned = message.mentions.has(botId, {
        ignoreEveryone: true,
        ignoreRoles: true,
      });
      const active = isActiveChannel(message.channelId);
      const repliedToBot =
        !isDm && !mentioned && !active ? await isReplyingToBot(message, botId) : false;

      if (!isDm && !mentioned && !repliedToBot && !active) {
        return;
      }

      if (!canSendInChannel(message)) {
        logger.debug({ channelId: message.channelId }, 'Missing send permission');
        return;
      }

      const cleanText = message.cleanContent?.trim() ?? '';
      const mediaItems = buildMediaItemsForMessage(message);
      if (!cleanText && mediaItems.length === 0) return;

      const isGroupActiveChannel = !isDm && active && !mentioned && !repliedToBot;
      const shouldMergeFollowups = isDm || active;
      const key = shouldMergeFollowups
        ? `${message.channelId}:${message.author.id}`
        : `${message.channelId}:${message.id}`;

      await merger.submit(
        key,
        {
          message,
          text: cleanText,
          attachments: mediaItems,
          createdAt: message.createdTimestamp,
        },
        (turn) =>
          handleChatTurn(
            turn,
            { isDm, isGroupActiveChannel },
            deps,
          ),
      );
    } catch (err) {
      logger.error({ err, messageId: message.id }, 'Error in MessageCreate handler');
    }
  });
}

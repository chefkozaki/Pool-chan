import { ChannelType, type Message } from 'discord.js';
import type { AffectionManager } from '../affection/manager.js';
import { buildSystemPrompt } from '../ai/prompt.js';
import type { AIPart, AIProvider } from '../ai/provider.js';
import { env } from '../config/env.js';
import { sendReplyOrFile, startTypingLoop } from '../discord/sender.js';
import { extractMediaLinks, type MediaItem } from '../media/linkResolver.js';
import { processMediaItems } from '../media/processor.js';
import {
  checkQuota,
  getDecryptedUserKeys,
  incrementQuota,
} from '../memory/apiKeyStore.js';
import { getContextStore } from '../memory/contextStore.js';
import {
  getChannelMemory,
  getGuildMemory,
  getUserMemory,
} from '../memory/memoryStore.js';
import { saveMessage } from '../memory/messageBank.js';
import type { ToolRegistry } from '../tools/registry.js';
import type { ToolGroupManager } from '../tools/toolGroups.js';
import { logger } from '../utils/logger.js';
import type { MergedTurn } from './followupMerger.js';
import {
  buildChannelHistory,
  buildReplyContext,
  collectMessageAttachments,
  extractForwardedParts,
} from './historyBuilder.js';
import { postProcessReply } from './postProcessor.js';

export interface ChatPipelineDeps {
  aiProvider: AIProvider;
  affection: AffectionManager;
  toolRegistry: ToolRegistry;
  toolGroups: ToolGroupManager;
}

function getNextMidnightPacificUnix(): number {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const secondsIntoDay = get('hour') * 3600 + get('minute') * 60 + get('second');
  const remainingSec = Math.max(60, 86400 - secondsIntoDay);
  return Math.floor(Date.now() / 1000) + remainingSec;
}

export function buildMediaItemsForMessage(msg: Message): MediaItem[] {
  const direct = collectMessageAttachments(msg);
  const fwd = extractForwardedParts(msg);
  return [...direct, ...fwd.mediaItems];
}

export async function handleChatTurn(
  turn: MergedTurn<Message>,
  options: { isDm: boolean; isGroupActiveChannel: boolean },
  deps: ChatPipelineDeps,
): Promise<void> {
  const message = turn.latestMessage;
  const userId = message.author.id;
  const channelId = message.channelId;
  const guildId = message.guildId;
  const displayName =
    message.member?.displayName ?? message.author.displayName ?? message.author.username;

  if (turn.signal.aborted) return;

  // Tick lazy tool group TTL once per incoming user turn
  const expiredGroups = deps.toolGroups.tickChannel(channelId);
  if (expiredGroups.length > 0) {
    logger.debug({ channelId, expiredGroups }, 'Expired tool groups');
  }

  const userKeys = getDecryptedUserKeys(userId);
  const isAdmin = env.adminIds.has(userId);
  if (!isAdmin && !checkQuota(userId, env.freeTierDailyLimit, userKeys.length > 0)) {
    const resetUnix = getNextMidnightPacificUnix();
    await sendReplyOrFile(
      message.channel,
      `Hmph! Hôm nay cậu hết lượt miễn phí rồi đó! Chờ đến <t:${resetUnix}:R> hoặc dùng \`/apikey add\` để tự gắn Groq API key của cậu vào đi~`,
      { replyTo: message, isDm: options.isDm },
    );
    return;
  }

  const typing = startTypingLoop(message.channel);
  const turnStartMs = Date.now();

  try {
    const [linkMedia, replyCtx, history] = await Promise.all([
      extractMediaLinks(
        turn.mergedText,
        turn.mergedAttachments.map((a) => a.url),
      ),
      buildReplyContext(message),
      buildChannelHistory(message.channel, message, env.historyLimit, turn.signal),
    ]);
    const allCurrentMedia = [...turn.mergedAttachments, ...linkMedia];

    // Deduplicate replied media if already attached
    const seenUrls = new Set(allCurrentMedia.map((m) => m.url));
    const replyExtraMedia = replyCtx.mediaItems.filter((m) => !seenUrls.has(m.url));

    const [currentMediaParts, replyMediaParts] = await Promise.all([
      processMediaItems(allCurrentMedia, turn.signal),
      processMediaItems(replyExtraMedia, turn.signal),
    ]);

    if (turn.signal.aborted) return;

    const prepMs = Date.now() - turnStartMs;

    const affectionSnap = deps.affection.onInteraction(userId);
    const affectionBlock = deps.affection.buildPromptBlock(affectionSnap);
    const userMem = getUserMemory(userId);
    const channelMem = getChannelMemory(channelId);
    const guildMem = guildId ? getGuildMemory(guildId) : '';

    const isNsfw =
      message.channel.type === ChannelType.GuildText && message.channel.nsfw;

    const trainingCtx = getContextStore().getPromptContext();
    const systemPrompt = buildSystemPrompt({
      isGroupChannel: options.isGroupActiveChannel && !options.isDm,
      isNsfwChannel: isNsfw || options.isDm,
      longTermContext: trainingCtx.text,
      longTermContextVersion: trainingCtx.version,
    });

    const channelName =
      'name' in message.channel && message.channel.name
        ? message.channel.name
        : 'Direct Message';

    const metadataLines = [
      '== Tin nhắn mới ==',
      '## METADATA',
      `Time (UTC): ${new Date().toISOString()}`,
      `Timezone mặc định: ${env.timezone}`,
      guildId ? `Server: ${message.guild?.name ?? guildId}` : 'Server: DM',
      `Channel: ${channelName}`,
      `User: ${displayName} (ID: ${userId})`,
      Object.keys(userMem).length > 0
        ? `User saved memory: ${JSON.stringify(userMem)}`
        : '',
      channelMem ? `Channel memory: ${channelMem}` : '',
      guildMem ? `Guild memory: ${guildMem}` : '',
      affectionBlock,
      replyCtx.contextText ? `Reply context: ${replyCtx.contextText}` : '',
      '## USER INPUT',
      `${displayName}: ${turn.mergedText || (allCurrentMedia.length > 0 ? '[Gửi tệp đính kèm]' : '')}`,
    ]
      .filter(Boolean)
      .join('\n');

    const currentParts: AIPart[] = [
      ...replyMediaParts,
      ...currentMediaParts,
      { text: metadataLines },
    ];

    const aiStartMs = Date.now();
    const result = await deps.aiProvider.generate({
      systemPrompt,
      history,
      currentParts,
      userKeys,
      signal: turn.signal,
      getTools: () => deps.toolRegistry.getDeclarationsForChannel(channelId, deps.toolGroups),
      onToolCall: (name, args) =>
        deps.toolRegistry.execute(name, args, {
          userId,
          userName: displayName,
          channelId,
          guildId,
          client: message.client,
          message,
          toolGroups: deps.toolGroups,
        }),
    });
    const aiMs = Date.now() - aiStartMs;
    logger.info({ channelId, model: result.modelUsed, prepMs, aiMs }, 'Chat turn timing');

    if (turn.signal.aborted || result.error === 'aborted') {
      return;
    }

    if (result.error) {
      typing.stop();
      const errReply =
        result.error === 'rate_limit'
          ? 'Á—! Hệ thống đang chạm giới hạn lượt gọi (429) rồi, chờ chút rồi nhắn lại với mình nhé!'
          : result.error === 'overloaded'
            ? 'Hmph, máy chủ Groq AI đang quá tải tạm thời (503) rồi! Chờ vài giây rồi nhắn lại nhé.'
            : result.error === 'invalid_keys'
              ? 'Hmph, API key bị từ chối hết rồi! Nhờ admin hoặc cậu kiểm tra lại key bằng `/apikey list` đi.'
              : 'Ưm... đầu óc mình tự nhiên trục trặc kết nối tới máy chủ AI rồi, thử lại sau một chút nhé.';
      await sendReplyOrFile(message.channel, errReply, {
        replyTo: message,
        isDm: options.isDm,
      });
      return;
    }

    if (!isAdmin) {
      incrementQuota(userId);
    }

    const processed = postProcessReply(result.text, {
      allowIgnore: options.isGroupActiveChannel && !options.isDm,
      userId,
      affection: deps.affection,
    });

    typing.stop();

    if (processed.ignored) {
      logger.debug({ channelId, messageId: message.id }, 'Pool-chan chose to ignore message');
      return;
    }

    const sentMsg = await sendReplyOrFile(message.channel, processed.text, {
      replyTo: message,
      isDm: options.isDm,
    });

    // Persist conversation turns to SQLite message_bank for FTS5 long-term search
    if (turn.mergedText) {
      saveMessage({
        messageId: message.id,
        userId,
        channelId,
        guildId,
        authorName: displayName,
        content: turn.mergedText,
        isBot: false,
        createdAt: message.createdTimestamp,
      });
    }
    if (sentMsg) {
      saveMessage({
        messageId: sentMsg.id,
        userId,
        channelId,
        guildId,
        authorName: 'Pool-chan',
        content: processed.text,
        isBot: true,
        createdAt: sentMsg.createdTimestamp,
      });
    }
  } catch (err) {
    if (!turn.signal.aborted) {
      logger.error({ err, channelId, messageId: message.id }, 'Unhandled chat pipeline error');
    }
  } finally {
    typing.stop();
  }
}

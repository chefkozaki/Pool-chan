import {
  AttachmentBuilder,
  EmbedBuilder,
  type Message,
  type TextBasedChannel,
} from 'discord.js';
import {
  DISCORD_CHUNK_SIZE,
  FILE_FALLBACK_THRESHOLD,
} from '../config/constants.js';
import { logger } from '../utils/logger.js';

export function splitDiscordMessage(
  text: string,
  maxLen = DISCORD_CHUNK_SIZE,
): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  if (normalized.length <= maxLen) return [normalized];

  const chunks: string[] = [];
  let remaining = normalized;
  let openFenceLang: string | null = null;

  while (remaining.length > 0) {
    const prefix = openFenceLang !== null ? `\`\`\`${openFenceLang}\n` : '';
    const reserveClose = 4; // "\n```"
    const budget = Math.max(200, maxLen - prefix.length - reserveClose);

    if (prefix.length + remaining.length <= maxLen) {
      chunks.push(prefix + remaining);
      break;
    }

    let cut = remaining.lastIndexOf('\n', budget);
    if (cut < budget * 0.4) {
      cut = remaining.lastIndexOf(' ', budget);
    }
    if (cut <= 0) {
      cut = budget;
    }

    let piece = remaining.slice(0, cut);
    remaining = remaining.slice(cut).replace(/^\n/, '');

    // Track fenced code blocks across the split
    let nextFenceLang: string | null = openFenceLang;
    for (const line of piece.split('\n')) {
      const m = line.match(/^\s*```([a-zA-Z0-9_+-]*)/);
      if (m) {
        if (nextFenceLang === null) {
          nextFenceLang = m[1] ?? '';
        } else {
          nextFenceLang = null;
        }
      }
    }

    if (nextFenceLang !== null) {
      piece += '\n```';
    }

    chunks.push(prefix + piece);
    openFenceLang = nextFenceLang;
  }

  return chunks;
}

export interface TypingController {
  stop: () => void;
}

export function startTypingLoop(channel: TextBasedChannel): TypingController {
  let stopped = false;

  const trigger = () => {
    if (stopped || !channel.isSendable()) return;
    channel.sendTyping().catch(() => {
      // Ignore missing permissions / aborted typing
    });
  };

  trigger();
  const interval = setInterval(trigger, 8000);
  interval.unref?.();

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(interval);
    },
  };
}

export function sanitizeMentions(text: string): string {
  return text.replace(/@everyone/g, '@\u200beveryone').replace(/@here/g, '@\u200bhere');
}

export async function sendReplyOrFile(
  channel: TextBasedChannel,
  rawContent: string,
  options: {
    replyTo?: Message;
    isDm: boolean;
    gifUrl?: string | null;
  },
): Promise<Message | null> {
  if (!channel.isSendable()) return null;
  const safeContent = sanitizeMentions(rawContent).trim();
  const gifEmbed = options.gifUrl
    ? new EmbedBuilder()
        .setImage(options.gifUrl)
        .setColor(0xff7eb6)
        .setFooter({ text: 'Powered by GIPHY' })
    : null;

  if (!safeContent && !gifEmbed) return null;

  const allowedMentions = { parse: ['users' as const], repliedUser: false };

  if (!safeContent && gifEmbed) {
    try {
      if (!options.isDm && options.replyTo) {
        return await options.replyTo.reply({
          embeds: [gifEmbed],
          allowedMentions,
        });
      }
      return await channel.send({
        embeds: [gifEmbed],
        allowedMentions,
      });
    } catch (err) {
      logger.warn({ err }, 'Failed sending GIF reply, retrying channel.send');
      return channel.send({
        embeds: [gifEmbed],
        allowedMentions,
      });
    }
  }

  if (safeContent.length > FILE_FALLBACK_THRESHOLD) {
    const file = new AttachmentBuilder(Buffer.from(safeContent, 'utf8'), {
      name: 'poolchan_response.md',
    });
    const intro = 'Hmph, nội dung hơi dài nên mình gói thành tệp cho cậu dễ đọc đấy!';
    const payload = {
      content: intro,
      files: [file],
      ...(gifEmbed ? { embeds: [gifEmbed] } : {}),
      allowedMentions,
    };
    if (!options.isDm && options.replyTo) {
      return options.replyTo.reply(payload);
    }
    return channel.send(payload);
  }

  const chunks = splitDiscordMessage(safeContent);
  let firstSent: Message | null = null;

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i]!;
    const embeds = gifEmbed && i === chunks.length - 1 ? [gifEmbed] : undefined;
    try {
      if (i === 0 && !options.isDm && options.replyTo) {
        firstSent = await options.replyTo.reply({
          content: chunk,
          ...(embeds ? { embeds } : {}),
          allowedMentions,
        });
      } else {
        const sent = await channel.send({
          content: chunk,
          ...(embeds ? { embeds } : {}),
          allowedMentions,
        });
        if (!firstSent) firstSent = sent;
      }
    } catch (err) {
      logger.warn({ err }, 'Failed sending chunk, retrying channel.send');
      const sent = await channel.send({
        content: chunk,
        ...(embeds ? { embeds } : {}),
        allowedMentions,
      });
      if (!firstSent) firstSent = sent;
    }
  }

  return firstSent;
}

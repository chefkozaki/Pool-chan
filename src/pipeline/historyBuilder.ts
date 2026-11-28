import type { Message, TextBasedChannel } from 'discord.js';
import type { AIMessage, AIPart } from '../ai/provider.js';
import { HISTORY_MEDIA_MESSAGES_LIMIT } from '../config/constants.js';
import { extractMediaLinks, type MediaItem } from '../media/linkResolver.js';
import { processMediaItems } from '../media/processor.js';
import { getClearCheckpoint } from '../memory/channelConfig.js';
import { logger } from '../utils/logger.js';

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `[${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())} ${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}]`;
}

export function extractForwardedParts(msg: Message): {
  text: string;
  mediaItems: MediaItem[];
} {
  const snapshots = msg.messageSnapshots;
  if (!snapshots || snapshots.size === 0) {
    return { text: '', mediaItems: [] };
  }

  const bodies: string[] = [];
  const mediaItems: MediaItem[] = [];

  for (const snap of snapshots.values()) {
    const content = (snap.content ?? '').trim();
    if (content) bodies.push(content);
    for (const emb of snap.embeds ?? []) {
      if (emb.description) {
        bodies.push(`(Embed: ${emb.title || 'No title'}) ${emb.description}`);
      }
    }
    for (const att of snap.attachments.values()) {
      mediaItems.push({
        url: att.url,
        filename: att.name ?? 'forwarded_attachment',
        contentType: att.contentType,
        size: att.size,
      });
    }
  }

  if (bodies.length === 0 && mediaItems.length === 0) {
    return { text: '', mediaItems: [] };
  }
  const header = `(Forwarded message${mediaItems.length > 0 ? ` with ${mediaItems.length} attachment(s)` : ''})`;
  return {
    text: bodies.length > 0 ? `${header}\n${bodies.join('\n')}` : header,
    mediaItems,
  };
}

export function collectMessageAttachments(msg: Message): MediaItem[] {
  const items: MediaItem[] = [];
  for (const att of msg.attachments.values()) {
    items.push({
      url: att.url,
      filename: att.name ?? 'attachment',
      contentType: att.contentType,
      size: att.size,
    });
  }
  return items;
}

export interface ReplyContextResult {
  contextText: string;
  mediaItems: MediaItem[];
}

export async function buildReplyContext(message: Message): Promise<ReplyContextResult> {
  if (!message.reference?.messageId) {
    return { contextText: '', mediaItems: [] };
  }

  try {
    const refMsg = await message.fetchReference();
    const author = refMsg.member?.displayName ?? refMsg.author.displayName ?? refMsg.author.username;
    const parts: string[] = [];
    const mediaItems = collectMessageAttachments(refMsg);

    let text = refMsg.content?.trim() ?? '';
    const fwd = extractForwardedParts(refMsg);
    if (fwd.text) {
      text = text ? `${text}\n${fwd.text}` : fwd.text;
    }
    mediaItems.push(...fwd.mediaItems);

    if (refMsg.embeds.length > 0 && refMsg.author.id !== message.client.user?.id) {
      for (const emb of refMsg.embeds) {
        if (emb.description) {
          parts.push(`(Embed: ${emb.title || 'No title'}) ${emb.description}`);
        }
      }
    }

    for (const item of mediaItems) {
      parts.push(`[Attachment: ${item.filename} | URL: ${item.url}]`);
    }

    const linkMedia = await extractMediaLinks(
      text,
      mediaItems.map((m) => m.url),
    );
    mediaItems.push(...linkMedia);

    const combinedBody = [text, ...parts].filter(Boolean).join(' ');
    const snippet =
      combinedBody.length > 500 ? `${combinedBody.slice(0, 500)}...` : combinedBody;

    return {
      contextText: snippet
        ? `(Referencing to ${author}: ${snippet})`
        : `(Replying to ${author})`,
      mediaItems,
    };
  } catch (err) {
    logger.debug({ err, messageId: message.id }, 'Could not resolve reply reference');
    return { contextText: '', mediaItems: [] };
  }
}

export async function buildChannelHistory(
  channel: TextBasedChannel,
  currentMessage: Message,
  limit: number,
  signal?: AbortSignal,
): Promise<AIMessage[]> {
  const botId = currentMessage.client.user?.id;
  const checkpoint = getClearCheckpoint(channel.id);
  const fetched = await channel.messages.fetch({
    limit: Math.max(1, Math.min(50, limit)),
    before: currentMessage.id,
  });

  // Sort oldest-first chronologically
  const ordered = Array.from(fetched.values())
    .filter((m) => {
      if (m.id === currentMessage.id) return false;
      if (checkpoint.clearBeforeTs > 0 && m.createdTimestamp <= checkpoint.clearBeforeTs) {
        return false;
      }
      if (checkpoint.clearBeforeMsgId && m.id === checkpoint.clearBeforeMsgId) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

  // Choose at most HISTORY_MEDIA_MESSAGES_LIMIT most recent messages to inline media for
  const mediaEnabledIds = new Set<string>();
  for (let i = ordered.length - 1; i >= 0 && mediaEnabledIds.size < HISTORY_MEDIA_MESSAGES_LIMIT; i -= 1) {
    const m = ordered[i]!;
    if (m.attachments.size > 0 || (m.messageSnapshots?.size ?? 0) > 0) {
      mediaEnabledIds.add(m.id);
    }
  }

  const historyEntries = await Promise.all(
    ordered.map(async (msg): Promise<AIMessage | null> => {
      if (signal?.aborted) return null;

      const isModel = Boolean(botId && msg.author.id === botId);
      const role: 'user' | 'model' = isModel ? 'model' : 'user';
      const textPieces: string[] = [];

      const authorName =
        msg.member?.displayName ?? msg.author.displayName ?? msg.author.username;
      const prefix = isModel ? '' : `${formatTimestamp(msg.createdAt)} ${authorName}: `;
      const editedTag = !isModel && msg.editedTimestamp ? ' (edited)' : '';

      let body = msg.cleanContent?.trim() ?? '';
      const fwd = extractForwardedParts(msg);
      if (fwd.text) {
        body = body ? `${body}\n${fwd.text}` : fwd.text;
      }

      if (body) {
        textPieces.push(`${prefix}${body}${editedTag}`);
      }

      // Flatten embeds only on non-bot messages to prevent embed mimicry
      if (!isModel && msg.embeds.length > 0) {
        for (const emb of msg.embeds) {
          let embText = `(Embed: ${emb.title || 'No title'})`;
          if (emb.description) embText += `\nDescription: ${emb.description}`;
          for (const f of emb.fields) {
            embText += `\nField **${f.name}**: ${f.value}`;
          }
          textPieces.push(embText);
        }
      }

      const parts: AIPart[] = [];
      if (mediaEnabledIds.has(msg.id)) {
        const items = [...collectMessageAttachments(msg), ...fwd.mediaItems];
        const linkItems = await extractMediaLinks(
          msg.content ?? '',
          items.map((x) => x.url),
        );
        items.push(...linkItems);
        if (items.length > 0) {
          const mediaParts = await processMediaItems(items, signal);
          parts.push(...mediaParts);
        }
      } else if (msg.attachments.size > 0) {
        for (const att of msg.attachments.values()) {
          textPieces.push(`[Attachment: ${att.name ?? 'file'} | URL: ${att.url}]`);
        }
      }

      if (textPieces.length > 0) {
        parts.push({ text: textPieces.join('\n') });
      }

      return parts.length > 0 ? { role, parts } : null;
    }),
  );

  return historyEntries.filter((entry): entry is AIMessage => entry !== null);
}

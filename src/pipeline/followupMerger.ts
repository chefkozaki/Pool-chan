import type { Message } from 'discord.js';
import type { MediaItem } from '../media/linkResolver.js';

export interface BufferedEntry<T = Message> {
  message: T;
  text: string;
  attachments: MediaItem[];
  createdAt: number;
}

interface ActiveSlot<T> {
  controller: AbortController;
  entries: BufferedEntry<T>[];
  promise: Promise<void>;
}

export interface MergedTurn<T = Message> {
  latestMessage: T;
  mergedText: string;
  mergedAttachments: MediaItem[];
  signal: AbortSignal;
}

export class FollowupMerger<T = Message> {
  private readonly slots = new Map<string, ActiveSlot<T>>();

  constructor(private readonly delayMs: number) {}

  submit(
    key: string,
    entry: BufferedEntry<T>,
    handler: (turn: MergedTurn<T>) => Promise<void>,
  ): Promise<void> {
    const existing = this.slots.get(key);
    let entries: BufferedEntry<T>[];

    if (
      existing &&
      !existing.controller.signal.aborted &&
      existing.entries.length > 0 &&
      entry.createdAt - existing.entries[existing.entries.length - 1]!.createdAt < this.delayMs
    ) {
      existing.controller.abort();
      entries = [...existing.entries, entry];
    } else {
      entries = [entry];
    }

    const controller = new AbortController();
    const mergedText = entries
      .map((e) => e.text.trim())
      .filter(Boolean)
      .join('\n');
    const mergedAttachments = entries.flatMap((e) => e.attachments);

    const turn: MergedTurn<T> = {
      latestMessage: entries[entries.length - 1]!.message,
      mergedText,
      mergedAttachments,
      signal: controller.signal,
    };

    const promise = handler(turn).finally(() => {
      const current = this.slots.get(key);
      if (current && current.controller === controller) {
        this.slots.delete(key);
      }
    });

    this.slots.set(key, { controller, entries, promise });
    return promise;
  }

  abortAll(): void {
    for (const slot of this.slots.values()) {
      slot.controller.abort();
    }
    this.slots.clear();
  }
}

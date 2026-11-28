import type { AffectionManager } from '../affection/manager.js';

export interface PostProcessResult {
  ignored: boolean;
  text: string;
}

const LEAKED_REF_RE = /^\(Referencing to [^:\n]+:[\s\S]*?\)\s*/gim;
const LEAKED_ATT_RE = /\[Attachment:\s*[^|\]]+\|\s*URL:\s*https?:\/\/[^\]]+\]\s*/gi;

export function postProcessReply(
  rawText: string,
  options: {
    allowIgnore: boolean;
    userId: string;
    affection: AffectionManager;
  },
): PostProcessResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ignored: true, text: '' };
  }

  if (options.allowIgnore && trimmed.includes('<!-- ignore -->')) {
    return { ignored: true, text: '' };
  }

  let cleaned = trimmed
    .replace(/<!--\s*ignore\s*-->/gi, '')
    .replace(LEAKED_REF_RE, '')
    .replace(LEAKED_ATT_RE, '')
    .replace(/^Pool-chan:\s*/i, '')
    .trim();

  cleaned = options.affection.parseAndApplyTags(cleaned, options.userId);

  if (!cleaned) {
    return { ignored: true, text: '' };
  }

  return { ignored: false, text: cleaned };
}

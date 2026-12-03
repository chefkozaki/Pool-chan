import type { AffectionManager } from '../affection/manager.js';

export interface PostProcessResult {
  ignored: boolean;
  text: string;
  gifQuery: string | null;
}

const LEAKED_REF_RE = /^\(Referencing to [^:\n]+:[\s\S]*?\)\s*/gim;
const LEAKED_ATT_RE = /\[Attachment:\s*[^|\]]+\|\s*URL:\s*https?:\/\/[^\]]+\]\s*/gi;
const GIF_TAG_FIRST_RE = /<gif>([\s\S]*?)<\/gif>/i;
const GIF_TAG_ALL_RE = /<gif>[\s\S]*?<\/gif>/gi;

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
    return { ignored: true, text: '', gifQuery: null };
  }

  if (options.allowIgnore && trimmed.includes('<!-- ignore -->')) {
    return { ignored: true, text: '', gifQuery: null };
  }

  const gifMatch = trimmed.match(GIF_TAG_FIRST_RE);
  const rawGifQuery = gifMatch?.[1]?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? '';
  const gifQuery = rawGifQuery || null;

  let cleaned = trimmed
    .replace(/<!--\s*ignore\s*-->/gi, '')
    .replace(GIF_TAG_ALL_RE, '')
    .replace(LEAKED_REF_RE, '')
    .replace(LEAKED_ATT_RE, '')
    .replace(/^Pool-chan:\s*/i, '')
    .trim();

  cleaned = options.affection.parseAndApplyTags(cleaned, options.userId).trim();

  if (!cleaned && !gifQuery) {
    return { ignored: true, text: '', gifQuery: null };
  }

  return { ignored: false, text: cleaned, gifQuery };
}

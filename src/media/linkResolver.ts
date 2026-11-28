import path from 'node:path';
import { env } from '../config/env.js';
import { LRUCache } from '../utils/concurrency.js';
import { assertSafePublicUrl } from '../utils/ssrf.js';

export interface MediaItem {
  url: string;
  filename: string;
  contentType?: string | null;
  size?: number;
}

const DIRECT_MEDIA_RE =
  /https?:\/\/(?:(?:cdn\.discordapp\.com|media\.discordapp\.net)\/attachments\/[^\s<>)"']+|[^\s<>)"']+\.(?:png|jpe?g|webp|gif)(?:\?[^\s<>)"']*)?)/gi;

const GIF_PLATFORM_RE =
  /https?:\/\/(?:www\.)?(?:tenor\.com\/view\/[^\s<>)"']+|giphy\.com\/gifs\/[^\s<>)"']+|i\.imgur\.com\/[^\s<>)"']+|imgur\.com\/(?:a\/|gallery\/)?[^\s<>)"']+)/gi;

const linkCache = new LRUCache<string, string | null>(200, 10 * 3600 * 1000);

function stripTrailingPunctuation(raw: string): string {
  return raw.replace(/[),.;!?]+$/, '');
}

function urlBaseKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname.toLowerCase()}${u.pathname}`;
  } catch {
    return rawUrl;
  }
}

function filenameFromUrl(rawUrl: string, fallback = 'attachment'): string {
  try {
    const u = new URL(rawUrl);
    const base = path.basename(u.pathname);
    return base || fallback;
  } catch {
    return fallback;
  }
}

function extractMetaImage(html: string): string | null {
  const patterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
    /https:\/\/media\.tenor\.com\/[^\s"'<>]+?\.(?:gif|png|webp|jpg)/i,
    /https:\/\/media\d*\.giphy\.com\/media\/[^\s"'<>]+?\.(?:gif|webp|png|jpg)/i,
  ];
  for (const re of patterns) {
    const m = html.match(re);
    if (m?.[1]) return m[1].replace(/&amp;/g, '&');
    if (m?.[0] && m[0].startsWith('http')) return m[0];
  }
  return null;
}

export async function resolvePlatformMediaUrl(pageUrl: string): Promise<string | null> {
  const cached = linkCache.get(pageUrl);
  if (cached !== undefined) return cached;

  let resolved: string | null = null;
  try {
    const parsed = await assertSafePublicUrl(pageUrl);
    const host = parsed.hostname.toLowerCase();

    if (host.includes('tenor.com') && env.tenorApiKey) {
      const idMatch = parsed.pathname.match(/-(\d+)$/);
      if (idMatch?.[1]) {
        const apiUrl = `https://tenor.googleapis.com/v2/posts?ids=${encodeURIComponent(idMatch[1])}&key=${encodeURIComponent(env.tenorApiKey)}`;
        const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(6000) });
        if (resp.ok) {
          const data = (await resp.json()) as {
            results?: Array<{ media_formats?: { gif?: { url?: string }; tinygif?: { url?: string } } }>;
          };
          resolved =
            data.results?.[0]?.media_formats?.gif?.url ??
            data.results?.[0]?.media_formats?.tinygif?.url ??
            null;
        }
      }
    } else if (host.includes('giphy.com') && env.giphyApiKey) {
      const parts = parsed.pathname.split('-');
      const gifId = parts[parts.length - 1]?.replace(/[^a-zA-Z0-9]/g, '');
      if (gifId) {
        const apiUrl = `https://api.giphy.com/v1/gifs/${encodeURIComponent(gifId)}?api_key=${encodeURIComponent(env.giphyApiKey)}`;
        const resp = await fetch(apiUrl, { signal: AbortSignal.timeout(6000) });
        if (resp.ok) {
          const data = (await resp.json()) as {
            data?: { images?: { original?: { url?: string } } };
          };
          resolved = data.data?.images?.original?.url ?? null;
        }
      }
    }

    if (!resolved) {
      const resp = await fetch(parsed.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 Pool-chan/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (resp.ok) {
        const html = await resp.text();
        const candidate = extractMetaImage(html);
        if (candidate) {
          await assertSafePublicUrl(candidate);
          resolved = candidate;
        }
      }
    }
  } catch {
    resolved = null;
  }

  linkCache.set(pageUrl, resolved);
  return resolved;
}

export async function extractMediaLinks(
  text: string,
  existingUrls: Iterable<string> = [],
): Promise<MediaItem[]> {
  if (!text) return [];

  const seenBases = new Set<string>();
  for (const u of existingUrls) {
    seenBases.add(urlBaseKey(u));
  }

  const items: MediaItem[] = [];

  for (const rawMatch of text.match(DIRECT_MEDIA_RE) ?? []) {
    const clean = stripTrailingPunctuation(rawMatch);
    const key = urlBaseKey(clean);
    if (seenBases.has(key)) continue;
    try {
      await assertSafePublicUrl(clean, { skipDnsLookup: true });
    } catch {
      continue;
    }
    seenBases.add(key);
    items.push({
      url: clean,
      filename: filenameFromUrl(clean, 'image.png'),
    });
  }

  for (const rawMatch of text.match(GIF_PLATFORM_RE) ?? []) {
    const pageUrl = stripTrailingPunctuation(rawMatch);
    const pageKey = urlBaseKey(pageUrl);
    if (seenBases.has(pageKey)) continue;

    const mediaUrl = await resolvePlatformMediaUrl(pageUrl);
    if (!mediaUrl) continue;

    const mediaKey = urlBaseKey(mediaUrl);
    if (seenBases.has(mediaKey)) continue;

    seenBases.add(pageKey);
    seenBases.add(mediaKey);
    items.push({
      url: mediaUrl,
      filename: filenameFromUrl(mediaUrl, 'reaction.gif'),
    });
  }

  return items;
}

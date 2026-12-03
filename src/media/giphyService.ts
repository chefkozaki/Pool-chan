import { env } from '../config/env.js';
import { LRUCache } from '../utils/concurrency.js';
import { logger } from '../utils/logger.js';
import { assertSafePublicUrl } from '../utils/ssrf.js';

export interface GiphySearchOptions {
  apiKey?: string;
  rating?: 'g' | 'pg' | 'pg-13';
  fetchFn?: typeof fetch;
  signal?: AbortSignal;
  randomFn?: () => number;
}

interface GiphySearchResponse {
  data?: Array<{
    images?: {
      downsized_medium?: { url?: string };
      fixed_height?: { url?: string };
      original?: { url?: string };
    };
  }>;
}

const giphySearchCache = new LRUCache<string, string[]>(100, 10 * 60 * 1000);

export function clearGiphyCache(): void {
  giphySearchCache.clear();
}

function pickTopUrl(urls: string[], randomFn: () => number): string | null {
  if (urls.length === 0) return null;
  const topCount = Math.min(5, urls.length);
  const raw = randomFn();
  const clamped = Number.isFinite(raw) ? Math.min(0.999999, Math.max(0, raw)) : 0;
  const idx = Math.floor(clamped * topCount);
  return urls[idx] ?? urls[0] ?? null;
}

export async function searchGiphyGif(
  rawQuery: string,
  options: GiphySearchOptions = {},
): Promise<string | null> {
  const query = rawQuery.trim().replace(/\s+/g, ' ').slice(0, 80);
  const apiKey = (options.apiKey ?? env.giphyApiKey).trim();
  if (!query || !apiKey) return null;

  const rating = options.rating ?? 'pg';
  const randomFn = options.randomFn ?? Math.random;
  const cacheKey = `${rating}:${query.toLowerCase()}`;

  const cached = giphySearchCache.get(cacheKey);
  if (cached) {
    return pickTopUrl(cached, randomFn);
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  try {
    const signal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(5000)])
      : AbortSignal.timeout(5000);

    const url = new URL('https://api.giphy.com/v1/gifs/search');
    url.searchParams.set('api_key', apiKey);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', '8');
    url.searchParams.set('rating', rating);
    url.searchParams.set('lang', 'en');

    const resp = await fetchFn(url.toString(), {
      headers: { 'User-Agent': 'Pool-chan/1.0' },
      signal,
    });
    if (!resp.ok) {
      logger.warn({ status: resp.status, query }, 'Giphy search API returned non-OK status');
      return null;
    }

    const payload = (await resp.json()) as GiphySearchResponse;
    const validUrls: string[] = [];

    for (const item of payload.data ?? []) {
      const candidate =
        item.images?.downsized_medium?.url ??
        item.images?.fixed_height?.url ??
        item.images?.original?.url;
      if (!candidate) continue;
      try {
        await assertSafePublicUrl(candidate, { skipDnsLookup: true });
        validUrls.push(candidate);
      } catch {
        // Skip unsafe or malformed URL
      }
    }

    if (validUrls.length === 0) return null;

    giphySearchCache.set(cacheKey, validUrls);
    return pickTopUrl(validUrls, randomFn);
  } catch (err) {
    if (options.signal?.aborted) return null;
    logger.debug({ err, query }, 'Giphy GIF search failed');
    return null;
  }
}

import path from 'node:path';
import type { AIPart } from '../ai/provider.js';
import { MEDIA_CONCURRENCY, SIZE_LIMITS } from '../config/constants.js';
import { LRUCache, Semaphore } from '../utils/concurrency.js';
import { logger } from '../utils/logger.js';
import { assertSafePublicUrl } from '../utils/ssrf.js';
import {
  convertImageForVision,
  detectMime,
  formatTextAttachment,
  normalizeMime,
} from './converter.js';
import type { MediaItem } from './linkResolver.js';

const mediaSemaphore = new Semaphore(MEDIA_CONCURRENCY);
// Keep RAM bounded on low-memory hosts (<= 20 items, <= 1.5 MB each)
const processedMediaCache = new LRUCache<string, AIPart[]>(20, 10 * 60 * 1000);
const MAX_CACHEABLE_BYTES = 1.5 * 1024 * 1024;

function cacheIfSmall(key: string, parts: AIPart[], byteSize: number): void {
  if (byteSize <= MAX_CACHEABLE_BYTES) {
    processedMediaCache.set(key, parts);
  }
}

function mediaCacheKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    return `${u.hostname.toLowerCase()}${u.pathname}`;
  } catch {
    return rawUrl;
  }
}

function getLimitForMime(mime: string): number {
  if (mime === 'application/pdf') return SIZE_LIMITS.pdf;
  if (mime.startsWith('image/')) return SIZE_LIMITS.image;
  if (mime.startsWith('audio/')) return SIZE_LIMITS.audio;
  if (mime.startsWith('video/')) return SIZE_LIMITS.video;
  return SIZE_LIMITS.text;
}

function unsupportedPart(item: MediaItem, reason: string): AIPart[] {
  return [
    {
      text: `[Attachment cannot be read directly: ${item.filename} | URL: ${item.url} | Reason: ${reason}]`,
    },
  ];
}

async function downloadWithRetry(
  url: string,
  signal?: AbortSignal,
): Promise<Buffer> {
  await assertSafePublicUrl(url);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const combinedSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000);

      const resp = await fetch(url, {
        headers: { 'User-Agent': 'Pool-chan/1.0' },
        signal: combinedSignal,
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const arr = await resp.arrayBuffer();
      return Buffer.from(arr);
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Download failed');
}

async function processSingleMedia(
  item: MediaItem,
  signal?: AbortSignal,
): Promise<AIPart[]> {
  const cacheKey = mediaCacheKey(item.url);
  const cached = processedMediaCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  return mediaSemaphore.run(async () => {
    const maxPossible = SIZE_LIMITS.pdf;
    if (item.size && item.size > maxPossible) {
      return unsupportedPart(
        item,
        `file quá lớn (${(item.size / 1024 / 1024).toFixed(1)} MB)`,
      );
    }

    let rawBuffer: Buffer;
    try {
      rawBuffer = await downloadWithRetry(item.url, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : 'lỗi tải xuống';
      return unsupportedPart(item, msg);
    }

    if (rawBuffer.length === 0) {
      return unsupportedPart(item, 'tệp rỗng');
    }

    const detectedMime = await detectMime(rawBuffer, item.filename, item.contentType);
    const normalized = normalizeMime(detectedMime, item.filename);
    if (!normalized) {
      return unsupportedPart(item, `định dạng chưa hỗ trợ (${detectedMime})`);
    }

    const limit = getLimitForMime(normalized);
    if (rawBuffer.length > limit) {
      return unsupportedPart(
        item,
        `vượt giới hạn ${(limit / 1024 / 1024).toFixed(0)} MB cho ${normalized}`,
      );
    }

    if (normalized.startsWith('image/')) {
      try {
        const converted = await convertImageForVision(rawBuffer, normalized);
        const result: AIPart[] = [
          { text: `[Attachment: ${item.filename} | URL: ${item.url}]` },
          {
            inlineData: {
              mimeType: converted.mime,
              data: converted.buffer.toString('base64'),
            },
          },
        ];
        cacheIfSmall(cacheKey, result, converted.buffer.length);
        return result;
      } catch (err) {
        logger.warn({ err, filename: item.filename }, 'Image conversion failed');
        return unsupportedPart(item, 'không thể giải mã hình ảnh');
      }
    }

    if (normalized === 'text/plain') {
      const formatted = formatTextAttachment(rawBuffer, item.filename);
      const result: AIPart[] = [
        { text: `[Attachment: ${item.filename} | URL: ${item.url}]\n${formatted}` },
      ];
      cacheIfSmall(cacheKey, result, formatted.length);
      return result;
    }

    // PDF, audio, video passed directly as inlineData
    const ext = path.extname(item.filename).toLowerCase();
    logger.debug({ filename: item.filename, mime: normalized, ext }, 'Prepared media inlineData');
    const result: AIPart[] = [
      { text: `[Attachment: ${item.filename} | URL: ${item.url}]` },
      {
        inlineData: {
          mimeType: normalized,
          data: rawBuffer.toString('base64'),
        },
      },
    ];
    cacheIfSmall(cacheKey, result, rawBuffer.length);
    return result;
  });
}

export async function processMediaItems(
  items: MediaItem[],
  signal?: AbortSignal,
): Promise<AIPart[]> {
  if (items.length === 0) return [];

  const results = await Promise.allSettled(
    items.map((item) => processSingleMedia(item, signal)),
  );

  const parts: AIPart[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled') {
      parts.push(...res.value);
    } else if (signal?.aborted) {
      throw res.reason;
    } else {
      logger.warn({ err: res.reason }, 'Attachment processing failed');
    }
  }
  return parts;
}

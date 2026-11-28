import { z } from 'zod';
import { assertSafePublicUrl } from '../../utils/ssrf.js';
import type { ToolRegistry } from '../registry.js';

const webSearchSchema = z.object({
  queries: z.array(z.string().min(1).max(200)).min(1).max(3),
});

const fetchUrlSchema = z.object({
  url: z.string().url().max(1000),
  max_chars: z.number().int().min(500).max(12000).optional(),
});

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripHtml(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  );
}

function unwrapDdgUrl(rawHref: string): string {
  try {
    if (rawHref.startsWith('//')) {
      rawHref = `https:${rawHref}`;
    }
    const parsed = new URL(rawHref, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    return uddg ? decodeURIComponent(uddg) : parsed.toString();
  } catch {
    return rawHref;
  }
}

async function searchDuckDuckGo(query: string): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Pool-chan/1.0',
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`DuckDuckGo trả về HTTP ${resp.status}`);
  }
  const html = await resp.text();
  const results: Array<{ title: string; url: string; snippet: string }> = [];

  const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/gi;

  const links = Array.from(html.matchAll(linkRe));
  const snippets = Array.from(html.matchAll(snippetRe));

  for (let i = 0; i < Math.min(5, links.length); i += 1) {
    const match = links[i]!;
    const rawHref = match[1] ?? '';
    const title = stripHtml(match[2] ?? '');
    const snippetRaw = snippets[i]?.[1] ?? snippets[i]?.[2] ?? '';
    const snippet = stripHtml(snippetRaw);
    results.push({
      title,
      url: unwrapDdgUrl(rawHref),
      snippet,
    });
  }

  return results;
}

export function registerWebTools(registry: ToolRegistry): void {
  registry.register({
    name: 'web_search',
    description: 'Tìm kiếm thông tin mới nhất trên Internet bằng DuckDuckGo.',
    group: 'core',
    schema: webSearchSchema,
    parameters: {
      type: 'object',
      properties: {
        queries: {
          type: 'array',
          items: { type: 'string' },
          description: 'Danh sách 1-3 từ khóa tìm kiếm',
        },
      },
      required: ['queries'],
    },
    execute: async (args) => {
      const outputs = await Promise.all(
        args.queries.map(async (q) => {
          try {
            const results = await searchDuckDuckGo(q);
            return { query: q, results };
          } catch (err) {
            return { query: q, error: err instanceof Error ? err.message : 'Search failed' };
          }
        }),
      );
      return JSON.stringify(outputs);
    },
  });

  registry.register({
    name: 'fetch_url',
    description: 'Đọc nội dung văn bản từ một URL công khai (chặn IP nội bộ).',
    group: 'core',
    schema: fetchUrlSchema,
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL http/https cần đọc' },
        max_chars: { type: 'integer', description: 'Số ký tự tối đa (mặc định 8000)' },
      },
      required: ['url'],
    },
    execute: async (args) => {
      const safeUrl = await assertSafePublicUrl(args.url);
      const resp = await fetch(safeUrl.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 Pool-chan/1.0' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!resp.ok) {
        return JSON.stringify({ error: `HTTP ${resp.status}` });
      }
      const contentType = (resp.headers.get('content-type') ?? '').toLowerCase();
      if (!contentType.includes('text/') && !contentType.includes('json') && !contentType.includes('xml')) {
        return JSON.stringify({ error: `Loại nội dung không phải văn bản (${contentType})` });
      }
      const raw = await resp.text();
      const maxBytes = 2 * 1024 * 1024;
      const slicedRaw = raw.length > maxBytes ? raw.slice(0, maxBytes) : raw;
      const text = contentType.includes('html') ? stripHtml(slicedRaw) : slicedRaw;
      const maxChars = args.max_chars ?? 8000;
      return JSON.stringify({
        url: safeUrl.toString(),
        content: text.slice(0, maxChars),
        truncated: text.length > maxChars,
      });
    },
  });
}

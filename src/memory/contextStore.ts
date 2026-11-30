import fs from 'node:fs';
import path from 'node:path';
import {
  CONTEXT_CACHE_TTL_MS,
  MAX_TRAINING_CONTEXT_CHARS,
} from '../config/constants.js';
import { env } from '../config/env.js';

export const DEFAULT_HEADER_LINE = '# Pool-chan Long-Term Context';

export const DEFAULT_CONTEXT_TEMPLATE = `${DEFAULT_HEADER_LINE}

<!--
Tệp này lưu ngữ cảnh dài hạn (long-term context) cho Pool-chan.
Bạn có thể chỉnh sửa trực tiếp tệp này bằng Markdown hoặc dùng lệnh /train trên Discord.
Mọi ghi chú trong HTML comment sẽ tự động được bỏ qua trước khi gửi cho AI.
-->
`;

export interface ContextEntry {
  id: number;
  topic: string;
  content: string;
  author: string;
  createdAt: string;
}

export interface ContextSnapshot {
  filePath: string;
  rawContent: string;
  promptContent: string;
  truncated: boolean;
  entries: ContextEntry[];
  version: number;
  lastLoadedAt: number;
  stats: ContextCacheStats;
}

export interface ContextCacheStats {
  cacheHits: number;
  diskReads: number;
  version: number;
  ttlMs: number;
  maxPromptChars: number;
}

export interface ContextStoreOptions {
  ttlMs?: number;
  maxPromptChars?: number;
}

interface CachedContextState {
  rawContent: string;
  promptContent: string;
  truncated: boolean;
  entries: ContextEntry[];
  mtimeMs: number;
  size: number;
  lastCheckedAt: number;
  lastLoadedAt: number;
  version: number;
}

const ENTRY_BLOCK_REGEX =
  /<!--\s*train:start\s+id=(\d+)([^\n]*?)-->\r?\n([\s\S]*?)<!--\s*train:end\s+id=\1\s*-->/g;

function escapeHtmlComments(text: string): string {
  return text.replace(/<!--/g, '< !--').replace(/-->/g, '-- >');
}

function sanitizeAttribute(value: string): string {
  return escapeHtmlComments(value)
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .trim();
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const key = match[1];
    const val = match[2];
    if (key && val !== undefined) {
      attrs[key] = val;
    }
  }
  return attrs;
}

export function stripCommentsAndCleanForPrompt(raw: string): string {
  const withoutComments = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!withoutComments) return '';

  const lines = withoutComments.split('\n');
  const firstLine = lines[0]?.trim() ?? '';
  if (firstLine.toLowerCase() === DEFAULT_HEADER_LINE.toLowerCase()) {
    const rest = lines.slice(1).join('\n').trim();
    return rest;
  }

  return withoutComments;
}

export function buildPromptContent(
  raw: string,
  maxChars: number,
): { promptContent: string; truncated: boolean } {
  const cleaned = stripCommentsAndCleanForPrompt(raw);
  if (cleaned.length <= maxChars) {
    return { promptContent: cleaned, truncated: false };
  }

  const notice = '\n...(đã cắt bớt do vượt giới hạn ngữ cảnh)';
  const budget = Math.max(0, maxChars - notice.length);
  let sliced = cleaned.slice(0, budget);
  const lastNewline = sliced.lastIndexOf('\n');
  if (lastNewline >= budget * 0.6) {
    sliced = sliced.slice(0, lastNewline);
  }

  return {
    promptContent: `${sliced.trimEnd()}${notice}`,
    truncated: true,
  };
}

export function parseEntries(raw: string): ContextEntry[] {
  const entries: ContextEntry[] = [];
  const normalized = raw.replace(/\r\n/g, '\n');
  ENTRY_BLOCK_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = ENTRY_BLOCK_REGEX.exec(normalized)) !== null) {
    const id = Number(match[1]);
    const attrText = match[2] ?? '';
    let body = (match[3] ?? '').trim();

    const attrs = parseAttributes(attrText);
    const topic = attrs.topic?.trim() || `Ghi chú #${id}`;
    const author = attrs.author?.trim() || 'unknown';
    const createdAt = attrs.created?.trim() || '';

    const headingMatch = body.match(/^###\s+[^\n]*\n?([\s\S]*)$/);
    if (headingMatch) {
      body = (headingMatch[1] ?? '').trim();
    }

    entries.push({
      id,
      topic,
      content: body,
      author,
      createdAt,
    });
  }

  return entries;
}

/**
 * File-backed markdown store for Pool-chan's long-term context with two-tier
 * TTL + stat caching and write-through updates.
 */
export class ContextStore {
  public readonly filePath: string;
  private readonly ttlMs: number;
  private readonly maxPromptChars: number;
  private cache: CachedContextState | null = null;
  private cacheHits = 0;
  private diskReads = 0;

  constructor(filePath = env.contextFilePath, options: ContextStoreOptions = {}) {
    this.filePath = path.resolve(filePath);
    this.ttlMs = Math.max(0, options.ttlMs ?? CONTEXT_CACHE_TTL_MS);
    this.maxPromptChars = Math.max(100, options.maxPromptChars ?? MAX_TRAINING_CONTEXT_CHARS);
  }

  ensureFileExists(): void {
    if (fs.existsSync(this.filePath)) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, DEFAULT_CONTEXT_TEMPLATE, 'utf8');
  }

  private toSnapshot(state: CachedContextState): ContextSnapshot {
    return {
      filePath: this.filePath,
      rawContent: state.rawContent,
      promptContent: state.promptContent,
      truncated: state.truncated,
      entries: state.entries.map((e) => ({ ...e })),
      version: state.version,
      lastLoadedAt: state.lastLoadedAt,
      stats: this.getStatsFromState(state),
    };
  }

  private getStatsFromState(state: CachedContextState | null): ContextCacheStats {
    return {
      cacheHits: this.cacheHits,
      diskReads: this.diskReads,
      version: state?.version ?? 0,
      ttlMs: this.ttlMs,
      maxPromptChars: this.maxPromptChars,
    };
  }

  private buildState(
    rawContent: string,
    mtimeMs: number,
    size: number,
    now: number,
    version: number,
  ): CachedContextState {
    const { promptContent, truncated } = buildPromptContent(rawContent, this.maxPromptChars);
    const entries = parseEntries(rawContent);
    return {
      rawContent,
      promptContent,
      truncated,
      entries,
      mtimeMs,
      size,
      lastCheckedAt: now,
      lastLoadedAt: now,
      version,
    };
  }

  private writeAndCache(newRaw: string): CachedContextState {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, newRaw, 'utf8');
    const stat = fs.statSync(this.filePath);
    const now = Date.now();
    const prevVersion = this.cache?.version ?? 0;
    const changed = this.cache === null || this.cache.rawContent !== newRaw;
    const nextVersion = changed ? prevVersion + 1 : prevVersion;

    const nextState = this.buildState(newRaw, stat.mtimeMs, stat.size, now, nextVersion);
    this.cache = nextState;
    return nextState;
  }

  getSnapshot(forceReload = false): ContextSnapshot {
    const now = Date.now();

    if (this.cache && !forceReload) {
      if (now - this.cache.lastCheckedAt < this.ttlMs) {
        this.cacheHits += 1;
        return this.toSnapshot(this.cache);
      }

      try {
        const stat = fs.statSync(this.filePath);
        if (stat.mtimeMs === this.cache.mtimeMs && stat.size === this.cache.size) {
          this.cache.lastCheckedAt = now;
          this.cacheHits += 1;
          return this.toSnapshot(this.cache);
        }
      } catch {
        // File might have been deleted externally; fall through to reload/recreate
      }
    }

    this.ensureFileExists();
    const rawContent = fs.readFileSync(this.filePath, 'utf8');
    const stat = fs.statSync(this.filePath);
    this.diskReads += 1;

    const prevVersion = this.cache?.version ?? 0;
    const changed = this.cache === null || this.cache.rawContent !== rawContent;
    const nextVersion = changed ? prevVersion + 1 : prevVersion;

    const state = this.buildState(rawContent, stat.mtimeMs, stat.size, now, nextVersion);
    this.cache = state;
    return this.toSnapshot(state);
  }

  getPromptContext(): { text: string; version: number; truncated: boolean } {
    const snap = this.getSnapshot();
    return {
      text: snap.promptContent,
      version: snap.version,
      truncated: snap.truncated,
    };
  }

  listEntries(): ContextEntry[] {
    return this.getSnapshot().entries;
  }

  addEntry(
    content: string,
    options: { topic?: string; author?: string } = {},
  ): ContextEntry {
    const cleanBody = escapeHtmlComments(content.replace(/\r\n/g, '\n').trim());
    if (!cleanBody) {
      throw new Error('Nội dung context không được để trống.');
    }

    const snap = this.getSnapshot();
    const maxId = snap.entries.reduce((max, e) => (e.id > max ? e.id : max), 0);
    const id = maxId + 1;

    const rawTopic = options.topic?.trim();
    const topicHeading = rawTopic ? escapeHtmlComments(rawTopic.replace(/[\r\n]+/g, ' ').trim()) : `Ghi chú #${id}`;
    const safeTopicAttr = sanitizeAttribute(rawTopic || topicHeading);
    const safeAuthorAttr = sanitizeAttribute(options.author || 'unknown');
    const createdAt = new Date().toISOString();

    const block = [
      `<!-- train:start id=${id} topic="${safeTopicAttr}" author="${safeAuthorAttr}" created="${createdAt}" -->`,
      `### ${topicHeading}`,
      cleanBody,
      `<!-- train:end id=${id} -->`,
    ].join('\n');

    const base = snap.rawContent.trimEnd();
    const updatedRaw = base ? `${base}\n\n${block}\n` : `${block}\n`;
    this.writeAndCache(updatedRaw);

    return {
      id,
      topic: safeTopicAttr,
      content: cleanBody,
      author: safeAuthorAttr,
      createdAt,
    };
  }

  removeEntry(id: number): boolean {
    const snap = this.getSnapshot();
    const normalized = snap.rawContent.replace(/\r\n/g, '\n');
    const targetRegex = new RegExp(
      `\\n*<!--\\s*train:start\\s+id=${id}(?:\\s+[^\\n]*?)?-->\\n[\\s\\S]*?<!--\\s*train:end\\s+id=${id}\\s*-->\\n*`,
      'g',
    );

    if (!targetRegex.test(normalized)) {
      return false;
    }

    targetRegex.lastIndex = 0;
    const replaced = normalized
      .replace(targetRegex, '\n\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd();

    const nextRaw = replaced ? `${replaced}\n` : DEFAULT_CONTEXT_TEMPLATE;
    this.writeAndCache(nextRaw);
    return true;
  }

  clearEntries(): number {
    const snap = this.getSnapshot();
    const hadEntries = snap.entries.length;
    const hadManualContent = snap.promptContent.length > 0 && hadEntries === 0;
    const removedCount = hadEntries > 0 ? hadEntries : hadManualContent ? 1 : 0;

    if (snap.rawContent !== DEFAULT_CONTEXT_TEMPLATE) {
      this.writeAndCache(DEFAULT_CONTEXT_TEMPLATE);
    }

    return removedCount;
  }

  reload(): ContextSnapshot {
    return this.getSnapshot(true);
  }

  invalidate(): void {
    this.cache = null;
  }

  getStats(): ContextCacheStats {
    return this.getStatsFromState(this.cache);
  }
}

let sharedStore: ContextStore | null = null;

export function initContextStore(filePath = env.contextFilePath): ContextStore {
  const store = new ContextStore(filePath);
  store.getSnapshot(true);
  sharedStore = store;
  return store;
}

export function getContextStore(): ContextStore {
  if (!sharedStore) {
    return initContextStore();
  }
  return sharedStore;
}

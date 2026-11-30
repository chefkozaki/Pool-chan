import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildSystemPrompt, clearSystemPromptCache } from '../src/ai/prompt.js';
import { trainCommand } from '../src/discord/commands/train.js';
import { ContextStore } from '../src/memory/contextStore.js';

function withTempDir(fn: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'poolchan-ctx-'));
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('ContextStore creates fresh template with empty promptContent and 0 entries', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');
    const store = new ContextStore(filePath);
    const snap = store.getSnapshot();

    assert.equal(fs.existsSync(filePath), true);
    assert.equal(snap.promptContent, '');
    assert.equal(snap.entries.length, 0);
    assert.equal(snap.truncated, false);
    assert.equal(snap.version, 1);
  });
});

test('ContextStore addEntry writes markdown, strips HTML comments, increments IDs and sanitizes delimiters', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');
    const store = new ContextStore(filePath);

    const e1 = store.addEntry('Server chuyên về TypeScript <!-- unsafe -->!', {
      topic: 'Giới thiệu <!-- -->',
      author: 'tester',
    });
    const e2 = store.addEntry('Ưu tiên trả lời ngắn gọn với ví dụ cụ thể.', {
      topic: 'Phong cách',
      author: 'tester',
    });

    assert.equal(e1.id, 1);
    assert.equal(e2.id, 2);

    const snap = store.getSnapshot();
    assert.equal(snap.entries.length, 2);
    assert.equal(snap.entries[0]?.id, 1);
    assert.equal(snap.entries[1]?.id, 2);
    assert.ok(!snap.promptContent.includes('train:start'));
    assert.ok(!snap.promptContent.includes('train:end'));
    assert.ok(snap.promptContent.includes('Server chuyên về TypeScript'));
    assert.ok(snap.promptContent.includes('Ưu tiên trả lời ngắn gọn'));
    assert.ok(!snap.rawContent.includes('unsafe -->'));
  });
});

test('ContextStore caches within TTL, validates statSync after TTL, and detects external edits', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');

    // Within TTL (60_000ms): repeated reads hit cache with diskReads === 1
    const ttlStore = new ContextStore(filePath, { ttlMs: 60_000 });
    ttlStore.getPromptContext();
    ttlStore.getPromptContext();
    ttlStore.getPromptContext();
    const stats1 = ttlStore.getStats();
    assert.equal(stats1.diskReads, 1);
    assert.equal(stats1.cacheHits, 2);

    // After TTL (ttlMs = 0) with unchanged file: statSync skips disk read
    const statStore = new ContextStore(filePath, { ttlMs: 0 });
    const first = statStore.getSnapshot();
    const second = statStore.getSnapshot();
    const third = statStore.getSnapshot();
    assert.equal(first.version, second.version);
    assert.equal(second.version, third.version);
    assert.equal(statStore.getStats().diskReads, 1);
    assert.equal(statStore.getStats().cacheHits, 2);

    // External manual edit on disk triggers reload and increments version
    fs.appendFileSync(filePath, '\n## Ghi chú thủ công\nLuôn nhắc tên dự án Pool-chan.\n', 'utf8');
    const reloaded = statStore.reload();
    assert.equal(statStore.getStats().diskReads, 2);
    assert.equal(reloaded.version, first.version + 1);
    assert.ok(reloaded.promptContent.includes('Luôn nhắc tên dự án Pool-chan.'));
  });
});

test('ContextStore removeEntry removes only targeted block and preserves others + manual notes', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');
    const store = new ContextStore(filePath);
    store.ensureFileExists();
    fs.appendFileSync(filePath, '\n## Manual Section\nKeep this manual rule.\n', 'utf8');
    store.reload();

    store.addEntry('First entry body', { topic: 'One', author: 'u1' });
    store.addEntry('Second entry body', { topic: 'Two', author: 'u1' });

    const removed = store.removeEntry(1);
    assert.equal(removed, true);
    assert.equal(store.removeEntry(999), false);

    const snap = store.getSnapshot();
    assert.equal(snap.entries.length, 1);
    assert.equal(snap.entries[0]?.id, 2);
    assert.ok(!snap.promptContent.includes('First entry body'));
    assert.ok(snap.promptContent.includes('Second entry body'));
    assert.ok(snap.promptContent.includes('Keep this manual rule.'));
  });
});

test('ContextStore clearEntries resets file to template and empties promptContent', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');
    const store = new ContextStore(filePath);
    store.addEntry('Temporary training note', { topic: 'Temp', author: 'u1' });

    const count = store.clearEntries();
    assert.equal(count, 1);

    const snap = store.getSnapshot();
    assert.equal(snap.entries.length, 0);
    assert.equal(snap.promptContent, '');
    assert.equal(store.clearEntries(), 0);
  });
});

test('ContextStore truncates overly long content cleanly at maxPromptChars', () => {
  withTempDir((dir) => {
    const filePath = path.join(dir, 'context.md');
    const store = new ContextStore(filePath, { maxPromptChars: 150 });
    store.addEntry('A'.repeat(300), { topic: 'Long', author: 'u1' });

    const ctx = store.getPromptContext();
    assert.equal(ctx.truncated, true);
    assert.ok(ctx.text.length <= 150);
    assert.ok(ctx.text.includes('đã cắt bớt'));
  });
});

test('buildSystemPrompt injects longTermContext before channel rules and caches by key + content', () => {
  clearSystemPromptCache();

  const withoutCtx = buildSystemPrompt({
    isGroupChannel: false,
    isNsfwChannel: false,
  });
  assert.ok(!withoutCtx.includes('Ngữ cảnh & Kiến thức dài hạn (context.md)'));

  const withCtx1 = buildSystemPrompt({
    isGroupChannel: true,
    isNsfwChannel: false,
    longTermContext: 'Quy tắc A: Trả lời ngắn gọn.',
    longTermContextVersion: 1,
  });
  const ctxIdx = withCtx1.indexOf('## Ngữ cảnh & Kiến thức dài hạn (context.md)');
  const channelRuleIdx = withCtx1.indexOf('## Quy tắc Kênh hiện tại');
  assert.ok(ctxIdx > -1);
  assert.ok(channelRuleIdx > ctxIdx);

  // Cached hit returns exact same string reference
  const withCtx1Again = buildSystemPrompt({
    isGroupChannel: true,
    isNsfwChannel: false,
    longTermContext: 'Quy tắc A: Trả lời ngắn gọn.',
    longTermContextVersion: 1,
  });
  assert.equal(withCtx1Again, withCtx1);

  // Invalidates when version or content changes
  const withCtx2 = buildSystemPrompt({
    isGroupChannel: true,
    isNsfwChannel: false,
    longTermContext: 'Quy tắc B: Luôn dùng ví dụ Python.',
    longTermContextVersion: 2,
  });
  assert.notEqual(withCtx2, withCtx1);
  assert.ok(withCtx2.includes('Quy tắc B: Luôn dùng ví dụ Python.'));

  clearSystemPromptCache();
});

test('/train slash command defines add, view, remove, clear, reload subcommands', () => {
  const json = trainCommand.data.toJSON();
  assert.equal(json.name, 'train');
  const subNames = (json.options ?? []).map((o) => o.name);
  assert.deepEqual(subNames, ['add', 'view', 'remove', 'clear', 'reload']);
});

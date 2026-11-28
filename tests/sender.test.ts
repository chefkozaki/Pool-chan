import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizeMentions, splitDiscordMessage } from '../src/discord/sender.js';

test('splitDiscordMessage keeps short text in single chunk', () => {
  const chunks = splitDiscordMessage('Hmph, chào cậu!');
  assert.deepEqual(chunks, ['Hmph, chào cậu!']);
});

test('splitDiscordMessage splits long text under maxLen', () => {
  const line = 'Đây là một câu khá dài để kiểm tra chia nhỏ tin nhắn.\n';
  const text = line.repeat(60);
  const chunks = splitDiscordMessage(text, 500);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 500);
  }
});

test('splitDiscordMessage closes and reopens fenced code blocks across chunks', () => {
  const codeBody = Array.from({ length: 40 }, (_, i) => `console.log("line_${i}");`).join('\n');
  const text = `\`\`\`ts\n${codeBody}\n\`\`\``;
  const chunks = splitDiscordMessage(text, 300);

  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0]!.startsWith('```ts\n'));
  assert.ok(chunks[0]!.endsWith('```'));
  assert.ok(chunks[1]!.startsWith('```ts\n'));
});

test('sanitizeMentions neutralizes @everyone and @here', () => {
  const out = sanitizeMentions('Này @everyone và @here!');
  assert.ok(!out.includes('@everyone'));
  assert.ok(!out.includes('@here'));
});

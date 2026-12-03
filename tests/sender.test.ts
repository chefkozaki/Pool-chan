import assert from 'node:assert/strict';
import test from 'node:test';
import type { Message, TextBasedChannel } from 'discord.js';
import type { AffectionManager } from '../src/affection/manager.js';
import { buildSystemPrompt } from '../src/ai/prompt.js';
import { sanitizeMentions, sendReplyOrFile, splitDiscordMessage } from '../src/discord/sender.js';
import { postProcessReply } from '../src/pipeline/postProcessor.js';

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

test('postProcessReply extracts and strips <gif> tags and handles GIF-only replies', () => {
  const fakeAffection = {
    parseAndApplyTags: (text: string) => text,
  } as unknown as AffectionManager;

  const withText = postProcessReply('Hmph! Đừng hiểu lầm! <gif>  anime   tsundere blush </gif>', {
    allowIgnore: false,
    userId: 'u1',
    affection: fakeAffection,
  });
  assert.equal(withText.ignored, false);
  assert.equal(withText.text, 'Hmph! Đừng hiểu lầm!');
  assert.equal(withText.gifQuery, 'anime tsundere blush');

  const gifOnly = postProcessReply('<gif>cat wave</gif>', {
    allowIgnore: false,
    userId: 'u1',
    affection: fakeAffection,
  });
  assert.equal(gifOnly.ignored, false);
  assert.equal(gifOnly.text, '');
  assert.equal(gifOnly.gifQuery, 'cat wave');

  const promptOn = buildSystemPrompt({ isGroupChannel: false, isNsfwChannel: false, giphyEnabled: true });
  const promptOff = buildSystemPrompt({ isGroupChannel: false, isNsfwChannel: false, giphyEnabled: false });
  assert.ok(promptOn.includes('<gif>'));
  assert.ok(!promptOff.includes('<gif>'));
});

test('sendReplyOrFile attaches Giphy embed with Powered by GIPHY footer', async () => {
  const sentPayloads: Array<Record<string, unknown>> = [];
  const fakeChannel = {
    isSendable: () => true,
    send: async (payload: Record<string, unknown>) => {
      sentPayloads.push(payload);
      return { id: 'sent-1', createdTimestamp: Date.now() } as unknown as Message;
    },
  } as unknown as TextBasedChannel;

  await sendReplyOrFile(fakeChannel, 'Này, nhìn đi!', {
    isDm: true,
    gifUrl: 'https://media.giphy.com/media/xyz/giphy.gif',
  });

  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0]?.content, 'Này, nhìn đi!');
  const embeds = sentPayloads[0]?.embeds as Array<{ toJSON: () => Record<string, unknown> }>;
  assert.equal(embeds.length, 1);
  const json = embeds[0]!.toJSON();
  assert.equal((json.image as { url?: string })?.url, 'https://media.giphy.com/media/xyz/giphy.gif');
  assert.equal((json.footer as { text?: string })?.text, 'Powered by GIPHY');
});

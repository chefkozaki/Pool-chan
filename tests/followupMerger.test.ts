import assert from 'node:assert/strict';
import test from 'node:test';
import { FollowupMerger } from '../src/pipeline/followupMerger.js';

test('FollowupMerger aborts previous in-flight turn and merges text + attachments', async () => {
  const merger = new FollowupMerger<{ id: string }>(4000);
  const abortedSignals: boolean[] = [];
  const processedTexts: string[] = [];
  const processedCounts: number[] = [];

  const firstPromise = merger.submit(
    'ch1:u1',
    {
      message: { id: 'm1' },
      text: 'Này Pool-chan',
      attachments: [{ url: 'https://example.com/1.png', filename: '1.png' }],
      createdAt: 1000,
    },
    async (turn) => {
      await new Promise((r) => setTimeout(r, 80));
      abortedSignals.push(turn.signal.aborted);
      if (!turn.signal.aborted) {
        processedTexts.push(turn.mergedText);
      }
    },
  );

  // Send follow-up 1 second later
  const secondPromise = merger.submit(
    'ch1:u1',
    {
      message: { id: 'm2' },
      text: 'xem hộ mình ảnh này với',
      attachments: [{ url: 'https://example.com/2.png', filename: '2.png' }],
      createdAt: 2000,
    },
    async (turn) => {
      await new Promise((r) => setTimeout(r, 20));
      abortedSignals.push(turn.signal.aborted);
      processedTexts.push(turn.mergedText);
      processedCounts.push(turn.mergedAttachments.length);
    },
  );

  await Promise.all([firstPromise, secondPromise]);

  assert.deepEqual(abortedSignals, [false, true]);
  assert.deepEqual(processedTexts, ['Này Pool-chan\nxem hộ mình ảnh này với']);
  assert.deepEqual(processedCounts, [2]);
});

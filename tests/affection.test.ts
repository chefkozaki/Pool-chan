import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBondTagDelta, getBondRank } from '../src/affection/bond.js';
import { AffectionManager } from '../src/affection/manager.js';
import { createInitialMoodState, decayMoodState } from '../src/affection/mood.js';
import { closeDatabase, initDatabase } from '../src/memory/db.js';

test('Mood emotions decay exponentially toward baseline', () => {
  const now = 1_000_000;
  const state = createInitialMoodState(now);
  state.emotions.anger = 0.9;
  decayMoodState(state, now + 35 * 60 * 1000); // 1 half-life for anger
  // 0.08 + (0.9 - 0.08) * 0.5 = 0.49
  assert.ok(Math.abs(state.emotions.anger - 0.49) < 0.02);
});

test('AffectionManager parses and strips <mood> and <bond> tags', () => {
  initDatabase(':memory:');
  try {
    const manager = new AffectionManager();
    manager.load();

    const cleaned = manager.parseAndApplyTags(
      'Đ-đừng có nhìn nữa! <mood>warmth+8 anger-3 | được khen</mood> <bond>3</bond>',
      'user-1',
    );
    assert.equal(cleaned, 'Đ-đừng có nhìn nữa!');

    const snap = manager.getSnapshot('user-1');
    assert.ok(snap.bond > 0);
    assert.equal(getBondRank(snap.bond).name, 'Stranger');
  } finally {
    closeDatabase();
  }
});

test('applyBondTagDelta enforces daily positive cap and negative cooldown', () => {
  initDatabase(':memory:');
  try {
    const baseNow = Date.UTC(2026, 10, 28, 10, 0, 0);
    let totalGain = 0;
    const gains: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const res = applyBondTagDelta('u2', 5, 'Asia/Ho_Chi_Minh', baseNow + i * 1000);
      gains.push(res.applied);
      totalGain += res.applied;
    }

    assert.equal(totalGain, 15);
    assert.equal(gains[gains.length - 1], 0);

    const neg1 = applyBondTagDelta('u2', -4, 'Asia/Ho_Chi_Minh', baseNow + 400_000);
    const neg2 = applyBondTagDelta('u2', -4, 'Asia/Ho_Chi_Minh', baseNow + 410_000);
    assert.equal(neg1.applied, -4);
    assert.equal(neg2.applied, 0);
  } finally {
    closeDatabase();
  }
});

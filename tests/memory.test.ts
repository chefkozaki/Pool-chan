import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addUserKey,
  getDecryptedUserKeys,
  listUserKeys,
} from '../src/memory/apiKeyStore.js';
import {
  getClearCheckpoint,
  isActiveChannel,
  isIgnoredChannel,
  listIgnoredChannels,
  replaceGuildIgnoredChannels,
  setActiveChannel,
  setClearCheckpoint,
  setIgnoredChannel,
} from '../src/memory/channelConfig.js';
import { closeDatabase, initDatabase } from '../src/memory/db.js';
import {
  forgetAllUserData,
  getUserMemory,
  setUserMemoryKey,
} from '../src/memory/memoryStore.js';
import { saveMessage, searchMessages } from '../src/memory/messageBank.js';

test('SQLite channel config, memory store, FTS5 search, BYOK and forgetme', () => {
  initDatabase(':memory:');

  try {
    // Channel config & /ignore picker replace
    setActiveChannel('c1', 'g1', true);
    assert.equal(isActiveChannel('c1'), true);

    setIgnoredChannel('c2', 'g1', true);
    assert.equal(isIgnoredChannel('c2'), true);

    replaceGuildIgnoredChannels('g1', ['c3', 'c4']);
    assert.equal(isIgnoredChannel('c2'), false);
    assert.deepEqual(listIgnoredChannels('g1').sort(), ['c3', 'c4']);

    setClearCheckpoint('c1', 'g1', 123456789, 'msg-99');
    assert.deepEqual(getClearCheckpoint('c1'), {
      clearBeforeTs: 123456789,
      clearBeforeMsgId: 'msg-99',
    });

    // User memory
    setUserMemoryKey('u1', 'nickname', 'Senpai');
    setUserMemoryKey('u1', 'hobby', 'Chơi cờ vua');
    assert.deepEqual(getUserMemory('u1'), {
      hobby: 'Chơi cờ vua',
      nickname: 'Senpai',
    });

    // FTS5 message bank including tricky punctuation query
    saveMessage({
      messageId: 'm1',
      userId: 'u1',
      channelId: 'c1',
      guildId: 'g1',
      authorName: 'Senpai',
      content: 'Hôm nay trời mưa to quá Pool-chan ơi',
      createdAt: 1000,
    });
    const hits = searchMessages('trời "mưa"* : - !', { channelId: 'c1' });
    assert.equal(hits.length, 1);
    assert.ok(hits[0]!.content.includes('trời mưa'));

    // Ensure FTS5 operator-like input never throws syntax errors
    assert.doesNotThrow(() => searchMessages('AND OR NOT "unclosed * : ( )', { channelId: 'c1' }));

    // BYOK encryption round-trip
    const secret = 'super-strong-test-secret';
    addUserKey('u1', 'AIzaSyTestKey12345678', 'main', secret);
    const masked = listUserKeys('u1', secret);
    assert.equal(masked.length, 1);
    assert.equal(masked[0]!.masked, 'AIza...5678');
    assert.deepEqual(getDecryptedUserKeys('u1', secret), ['AIzaSyTestKey12345678']);

    // Forget me removes everything for u1
    forgetAllUserData('u1');
    assert.deepEqual(getUserMemory('u1'), {});
    assert.equal(searchMessages('mưa', { userId: 'u1' }).length, 0);
    assert.equal(listUserKeys('u1', secret).length, 0);
  } finally {
    closeDatabase();
  }
});

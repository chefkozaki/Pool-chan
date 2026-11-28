import assert from 'node:assert/strict';
import test from 'node:test';
import { createToolRegistry } from '../src/tools/index.js';
import { ToolGroupManager } from '../src/tools/toolGroups.js';

test('ToolGroupManager expires loaded groups after 5 ticks and refreshes on reload', () => {
  const gm = new ToolGroupManager();
  assert.equal(gm.loadGroup('ch1', 'todo'), true);
  assert.deepEqual(gm.getLoadedGroups('ch1'), ['todo']);

  for (let i = 0; i < 4; i += 1) {
    assert.deepEqual(gm.tickChannel('ch1'), []);
  }
  assert.deepEqual(gm.getLoadedGroups('ch1'), ['todo']);

  // Refresh back to 5
  gm.loadGroup('ch1', 'todo');
  for (let i = 0; i < 4; i += 1) {
    assert.deepEqual(gm.tickChannel('ch1'), []);
  }
  assert.deepEqual(gm.tickChannel('ch1'), ['todo']);
  assert.deepEqual(gm.getLoadedGroups('ch1'), []);
});

test('ToolRegistry validates Zod schemas and enforces lazy group loading', async () => {
  const registry = createToolRegistry();
  const gm = new ToolGroupManager();
  const ctx = {
    userId: 'u1',
    userName: 'Tester',
    channelId: 'ch1',
    guildId: 'g1',
    toolGroups: gm,
  };

  // Unloaded group tool should be rejected until load_tools is called
  const blocked = JSON.parse(
    await registry.execute('todo_add', { text: 'Test' }, ctx),
  ) as { error?: string };
  assert.ok(blocked.error?.includes('chưa được nạp'));

  // Load via meta-tool
  await registry.execute('load_tools', { groups: ['todo'] }, ctx);
  const declNames = registry
    .getDeclarationsForChannel('ch1', gm)
    .map((d) => d.name);
  assert.ok(declNames.includes('todo_add'));

  // Malformed args rejected by Zod
  const invalid = JSON.parse(
    await registry.execute('todo_add', { text: '' }, ctx),
  ) as { error?: string };
  assert.ok(invalid.error?.includes('không hợp lệ'));
});

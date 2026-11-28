import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IGNORE_PICKER_CUSTOM_ID,
  buildIgnorePickerMessage,
  ignoreCommand,
} from '../src/discord/commands/ignore.js';
import { setIgnoredChannel } from '../src/memory/channelConfig.js';
import { closeDatabase, initDatabase } from '../src/memory/db.js';

test('/ignore slash command defines pick, add, remove, list subcommands', () => {
  const json = ignoreCommand.data.toJSON();
  assert.equal(json.name, 'ignore');
  const subNames = (json.options ?? []).map((o) => o.name);
  assert.deepEqual(subNames, ['pick', 'add', 'remove', 'list']);
});

test('buildIgnorePickerMessage pre-selects currently ignored guild channels', () => {
  initDatabase(':memory:');
  try {
    setIgnoredChannel('111111111111111111', 'guild-1', true);
    setIgnoredChannel('222222222222222222', 'guild-1', true);

    const payload = buildIgnorePickerMessage('guild-1');
    assert.ok(payload.content.includes('<#111111111111111111>'));
    assert.ok(payload.content.includes('<#222222222222222222>'));
    assert.equal(payload.components.length, 1);

    const menuJson = payload.components[0]!.components[0]!.toJSON() as {
      custom_id?: string;
      default_values?: Array<{ id: string }>;
    };
    assert.equal(menuJson.custom_id, IGNORE_PICKER_CUSTOM_ID);
    const defaultIds = (menuJson.default_values ?? []).map((d) => d.id).sort();
    assert.deepEqual(defaultIds, ['111111111111111111', '222222222222222222']);
  } finally {
    closeDatabase();
  }
});

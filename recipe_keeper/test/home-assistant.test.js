import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { dailyRecipe, discovery, publishSensors } from '../src/home-assistant.js';

test('the daily pick changes at local midnight and ignores directory ordering', () => {
  const a = { file: 'a.md' },
    b = { file: 'b.md' };
  const zone = 'Australia/Sydney';
  const pick = (files, utc) => dailyRecipe(files, zone, new Date(utc));
  assert.equal(pick([], '2027-01-01T00:00:00Z'), null);
  const first = pick([a, b], '2027-01-01T00:00:00Z');
  assert.equal(pick([b, a], '2027-01-01T12:59:59Z'), first);
  assert.notEqual(pick([a, b], '2027-01-01T13:00:00Z'), first);
});

test('discovery publishes only the title, count and sync status, and responds to HA restarts', async (t) => {
  const client = new EventEmitter(),
    sent = new Map();
  client.connected = true;
  client.publish = (channel, payload) => sent.set(channel, payload);
  client.subscribe = (channel) => assert.equal(channel, 'homeassistant/status');
  client.end = () => {};
  const sensors = publishSensors(
    () => ({
      daily: { title: 'Lemon slice', file: 'private.md' },
      count: 3,
      sync: { status: 'synced', conflicts: ['private.md'] },
    }),
    async () => ({}),
    () => client,
  );
  t.after(() => sensors.stop());
  await new Promise((resolve) => setImmediate(resolve));
  client.emit('connect');
  assert.equal(discovery().length, 3);
  for (const { topic, config } of discovery()) {
    assert.deepEqual(JSON.parse(sent.get(topic)), config);
    assert.ok(config.unique_id);
    assert.equal(sent.get(config.availability_topic), 'online');
  }
  assert.equal(sent.get('recipe_keeper/recipe_of_the_day'), 'Lemon slice');
  assert.equal(sent.get('recipe_keeper/recipe_count'), '3');
  assert.equal(sent.get('recipe_keeper/sync_status'), 'synced');
  assert.ok(!JSON.stringify([...sent]).includes('private.md'));
  sent.clear();
  client.emit('message', 'homeassistant/status', Buffer.from('online'));
  assert.equal(sent.size, 7);
});

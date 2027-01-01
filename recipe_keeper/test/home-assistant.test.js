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

test('menu discovery and sensors publish 7 weekly menu topics with safe attributes and no filenames', async (t) => {
  const { weekDatesISO } = await import('../src/home-assistant.js');
  assert.deepEqual(weekDatesISO('Australia/Sydney', new Date('2027-01-01T14:00:00Z')), [
    '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
  ]);

  const client = new EventEmitter(),
    sent = new Map();
  client.connected = true;
  client.publish = (channel, payload) => sent.set(channel, payload);
  client.subscribe = () => {};
  client.end = () => {};

  const dates = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'];
  const mealplan = {
    week: dates,
    entries: {
      '2026-12-28': [{ file: 'secret-monday.md', title: 'Miso ramen' }, { file: 'b.md', title: 'Dal' }],
    },
  };
  const sensors = publishSensors(
    () => ({ daily: { title: 'Miso ramen', file: 'miso.md' }, count: 2, sync: { status: 'synced' }, mealplan }),
    async () => ({}),
    () => client,
    { timeZone: 'Australia/Sydney', now: () => new Date('2027-01-01T14:00:00Z') },
  );
  t.after(() => sensors.stop());
  await new Promise((resolve) => setImmediate(resolve));
  client.emit('connect');

  assert.equal(sent.get('recipe_keeper/menu_mon'), 'Miso ramen, Dal');
  assert.equal(sent.get('recipe_keeper/menu_tue'), 'Nothing planned');
  const attrs = JSON.parse(sent.get('recipe_keeper/menu_mon/attr'));
  assert.equal(attrs.date, '2026-12-28');
  assert.equal(attrs.label, 'Mon 28 Dec');
  assert.equal(attrs.count, 2);
  assert.deepEqual(attrs.recipes, ['Miso ramen', 'Dal']);
  assert.ok(!JSON.stringify([...sent]).includes('secret-monday.md'), 'no recipe filenames published to MQTT');

  for (const { topic, config } of discovery()) {
    assert.deepEqual(JSON.parse(sent.get(topic)), config);
  }
  assert.equal(discovery().length, 10);
  const monCfg = JSON.parse(sent.get('homeassistant/sensor/recipe_keeper/menu_mon/config'));
  assert.equal(monCfg.default_entity_id, 'sensor.recipe_keeper_menu_mon');
  assert.equal(monCfg.json_attributes_topic, 'recipe_keeper/menu_mon/attr');
});

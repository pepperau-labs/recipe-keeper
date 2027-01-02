import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { cookbook } from '../src/server.js';

test('mealplan HTTP API persists outside cookbook folder and reports calendar sync status gracefully', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rk-mp-api-'));
  const dataDir = mkdtempSync(join(tmpdir(), 'rk-mp-data-'));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  });

  let failCalendar = false;
  const calendarCalls = [];
  const fakeCal = {
    entityId: 'calendar.recipe_keeper_food',
    async sync(entries) {
      calendarCalls.push(structuredClone(entries));
      if (failCalendar) throw new Error('HA offline');
      return { created: 1, deleted: 0 };
    },
  };

  const app = cookbook({ directory: dir, mealplanDir: dataDir, calendar: fakeCal }).listen(0, '127.0.0.1');
  t.after(() => app.close());
  await once(app, 'listening');
  const origin = 'http://127.0.0.1:' + app.address().port;

  // Create two recipes via API
  for (const [idx, title] of ['Miso ramen', 'Dal'].entries()) {
    const r = await fetch(origin + '/api/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: String(idx + 1).repeat(32), title, ingredients: ['200 g lentils'], steps: ['Simmer.'] }),
    });
    assert.equal(r.status, 200);
  }
  const lib = await (await fetch(origin + '/api/library')).json();
  const misoFile = lib.recipes.find((r) => r.title === 'Miso ramen').file;
  const dalFile = lib.recipes.find((r) => r.title === 'Dal').file;
  const files = [misoFile, dalFile];

  // Empty initial mealplan
  let mp = await (await fetch(origin + '/api/mealplan')).json();
  assert.deepEqual(mp.entries, {});
  assert.equal(mp.week.length, 7);
  assert.equal(mp.calendar.configured, true);

  const day = mp.week[1];
  const callsBefore = calendarCalls.length;
  // Save menu for one day
  let res = await fetch(origin + '/api/mealplan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates: { [day]: [files[0], files[1]] } }),
  });
  assert.equal(res.status, 200);
  mp = await res.json();
  assert.equal(mp.entries[day].length, 2);
  assert.equal(mp.entries[day][0].title, 'Miso ramen');
  assert.equal(mp.calendar.status, 'syncing');
  const status = async () => (await fetch(origin + '/api/mealplan/calendar')).json();
  assert.equal((await status()).status, 'synced');
  assert.equal(calendarCalls.length - callsBefore, 1);

  // mealplan.json lives in dataDir, never in cookbook folder (so git sync doesn't publish it)
  assert.ok(readdirSync(dataDir).includes('mealplan.json'));
  assert.ok(!readdirSync(dir).includes('mealplan.json'));
  assert.ok(readdirSync(dir).every((f) => f.endsWith('.md')));

  // Unknown recipe file -> 400 and state unchanged
  res = await fetch(origin + '/api/mealplan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates: { [day]: ['ghost.md'] } }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /not in the cookbook/i);

  // Calendar failure never loses local save and returns 200 with error status surfaced
  failCalendar = true;
  res = await fetch(origin + '/api/mealplan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ updates: { [day]: [files[0]] } }),
  });
  assert.equal(res.status, 200);
  mp = await res.json();
  assert.equal(mp.entries[day].length, 1);
  assert.equal((await status()).status, 'error');
  assert.match((await status()).message, /HA offline/);
});

async function fixture(t, calendar, options = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rk-menu-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (options.invalid) writeFileSync(join(root, 'mealplan.json'), '{"version":2,"entries":{}}');
  const app = cookbook({
    directory: join(root, 'recipes'), mealplanDir: root, calendar, calendarInterval: options.interval,
  }).listen(0, '127.0.0.1');
  t.after(() => app.close());
  await once(app, 'listening');
  return (path, data) => fetch('http://127.0.0.1:' + app.address().port + '/api/' + path, data && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    signal: AbortSignal.timeout(2000),
  });
}

test('blocked calendar writes never hold up local saves or race the next pass', async (t) => {
  const calls = [];
  const gate = Promise.withResolvers();
  const finished = Promise.withResolvers();
  const api = await fixture(t, {
    async sync(entries) {
      calls.push(entries);
      if (calls.length === 1) await gate.promise;
      else finished.resolve();
    },
  });
  const date = (await (await api('mealplan')).json()).today;
  const recipe = await (await api('recipes', {
    id: 'a'.repeat(32), title: 'Soup', ingredients: ['water'], steps: ['Heat'],
  })).json();
  const add = await (await api('mealplan', { add: { date, file: recipe.file } })).json();
  assert.equal(add.calendar.status, 'syncing');
  assert.equal(add.entries[date].length, 1);
  const stale = await api('mealplan', { updates: { [date]: [] }, expected: { [date]: [] } });
  assert.equal(stale.status, 409);
  assert.equal((await api('recipes', { ...recipe, title: 'New title', servings: 4 })).status, 200);
  assert.equal(calls.length, 1);
  gate.resolve();
  await finished.promise;
  assert.equal(calls.length, 2);
  assert.equal(calls[1][date][0].title, 'New title');
  assert.equal(calls[1][date][0].servings, 4);
  assert.equal((await api('mealplan', { remove: { date, file: recipe.file } })).status, 200);
  assert.deepEqual(calls.at(-1), {});
});

test('a broken planner blocks writes and calendar reconciliation but leaves the library usable', async (t) => {
  let attempts = 0;
  const api = await fixture(t, { async sync() { attempts++; } }, { invalid: true });
  assert.equal((await api('mealplan')).status, 503);
  assert.equal((await api('mealplan', { updates: {} })).status, 503);
  const library = await (await api('library')).json();
  assert.match(library.warnings[0], /Restore/);
  assert.equal(attempts, 0);
});

test('failed calendar sync recovers without another edit', { timeout: 3000 }, async (t) => {
  const recovered = Promise.withResolvers();
  let attempts = 0;
  const api = await fixture(t, {
    async sync() {
      if (++attempts === 1) throw new Error('Offline');
      recovered.resolve();
    },
  }, { interval: 25 });
  await recovered.promise;
  assert.equal((await (await api('mealplan/calendar')).json()).status, 'synced');
});

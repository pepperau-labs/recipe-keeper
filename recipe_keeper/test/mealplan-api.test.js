import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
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
  assert.equal(mp.calendar.status, 'synced');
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
  assert.equal(mp.calendar.status, 'error');
  assert.match(mp.calendar.message, /HA offline/);
});

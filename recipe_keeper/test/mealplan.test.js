import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMealplan, isIsoDate, mondayOfWeek } from '../src/mealplan.js';
import { InputError } from '../src/imports.js';

const recipes = [
  { file: 'a.md', title: 'Miso ramen', servings: 6, photos: ['a.webp'] },
  { file: 'b.md', title: 'Beef Rendang', servings: 4, photos: [] },
  { file: 'c.md', title: 'Dal', servings: null, photos: ['c.webp'] },
];

function setup(t, nowIso = '2027-01-05T12:00:00Z') {
  const dir = mkdtempSync(join(tmpdir(), 'rk-mealplan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'state', 'mealplan.json');
  return { file, make: () => createMealplan({ file, timeZone: 'Australia/Sydney', now: () => new Date(nowIso) }) };
}

test('date and Monday-week helpers handle cross-year weeks and timezone midnight', () => {
  assert.equal(isIsoDate('2027-01-05'), true);
  assert.equal(isIsoDate('2027-02-30'), false);
  assert.equal(isIsoDate('2027-1-5'), false);
  assert.equal(isIsoDate('tomorrow'), false);
  assert.equal(isIsoDate('2027-01-05T00:00:00Z'), false);
  assert.equal(mondayOfWeek('2027-01-01'), '2026-12-28');
  assert.equal(mondayOfWeek('2027-01-03'), '2026-12-28');
  assert.equal(mondayOfWeek('2027-01-04'), '2027-01-04');

  // 2027-01-01T14:00Z is 2027-01-02 01:00 in Sydney (AEDT, UTC+11).
  const sydney = createMealplan({
    file: join(tmpdir(), 'unused-rk-' + Date.now() + '.json'),
    timeZone: 'Australia/Sydney',
    now: () => new Date('2027-01-01T14:00:00Z'),
  });
  const snap = sydney.snapshot(recipes);
  assert.equal(snap.today, '2027-01-02');
  assert.equal(snap.week[0], '2026-12-28');
  assert.equal(snap.week[6], '2027-01-03');
});

test('applies day updates atomically, dedupes in order, persists and enriches snapshot', (t) => {
  const { file, make } = setup(t);
  const plan = make();
  const result = plan.applyUpdates(
    { '2027-01-04': ['b.md', 'a.md', 'b.md'], '2027-01-06': ['c.md'] },
    recipes,
  );
  assert.deepEqual(result['2027-01-04'].map((x) => x.file), ['b.md', 'a.md']);
  const onDisk = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(onDisk.version, 1);
  assert.equal(onDisk.entries['2027-01-06'][0].title, 'Dal');

  // New instance reloads from disk and joins live recipe details
  const reloaded = make();
  const snap = reloaded.snapshot(recipes);
  assert.deepEqual(snap.entries['2027-01-04'].map((x) => x.title), ['Beef Rendang', 'Miso ramen']);
  assert.equal(snap.entries['2027-01-04'][1].servings, 6);
  assert.deepEqual(snap.entries['2027-01-04'][1].photos, ['a.webp']);

  // Empty array removes that date's entry; stale recipes marked missing rather than crashing
  reloaded.applyUpdates({ '2027-01-06': [], '2027-01-07': ['a.md'] }, recipes);
  assert.equal(reloaded.rawEntries()['2027-01-06'], undefined);
  const snap2 = make().snapshot([recipes[1]]);
  assert.ok(snap2.entries['2027-01-07'][0].missing);
  assert.equal(snap2.entries['2027-01-07'][0].title, 'Miso ramen');
  assert.equal(snap2.entries['2027-01-06'], undefined);
});

test('rejects invalid updates with InputError and leaves previous state intact', (t) => {
  const { make } = setup(t);
  const plan = make();
  plan.applyUpdates({ '2027-01-04': ['a.md'] }, recipes);
  const bad = [
    { updates: { '2027-02-30': ['a.md'] } },
    { updates: { '2027-01-04': ['nope.md'] } },
    { updates: { '2027-01-04': ['a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md', 'a.md'] } },
    { updates: { '2027-01-04': 'a.md' } },
    { updates: {} },
    { updates: { '2027-01-04': [123] } },
  ];
  for (const b of bad) {
    assert.throws(() => plan.applyUpdates(b.updates, recipes), InputError);
  }
  assert.deepEqual(plan.rawEntries()['2027-01-04'].map((x) => x.file), ['a.md']);
});

test('adding a recipe preserves existing and missing entries and skips duplicates', (t) => {
  const { make } = setup(t);
  const plan = make();
  const date = '2027-01-05';
  plan.applyUpdates({ [date]: ['a.md'] }, recipes);
  const available = recipes.slice(1);
  assert.equal(plan.addRecipe(date, 'b.md', available), true);
  assert.equal(plan.addRecipe(date, 'b.md', available), false);
  assert.deepEqual(make().snapshot(available).entries[date].map(({ file, missing }) => [file, missing]), [
    ['a.md', true], ['b.md', false],
  ]);
});

test('adding a recipe rejects invalid dates, missing recipes and full days', (t) => {
  const { make } = setup(t);
  const plan = make();
  const date = '2027-01-05';
  const all = Array.from({ length: 13 }, (_, i) => ({ file: `dish-${i}.md`, title: `Dish ${i}` }));
  plan.applyUpdates({ [date]: all.slice(0, 12).map((r) => r.file) }, all);
  const before = plan.rawEntries();
  assert.throws(() => plan.addRecipe(date, all[12].file, all), /up to 12/);
  assert.throws(() => plan.addRecipe('2027-02-30', all[0].file, all), /valid planner date/);
  assert.throws(() => plan.addRecipe('2026-01-05', all[0].file, all), /valid planner date/);
  assert.throws(() => plan.addRecipe(date, 'missing.md', all), /not in the cookbook/);
  assert.deepEqual(plan.rawEntries(), before);
});

test('prunes historical plans, rejects expired edits and protects corrupt files', (t) => {
  const { file, make } = setup(t, '2027-01-10T00:00:00Z');
  const earlier = createMealplan({ file, now: () => new Date('2026-08-01T00:00:00Z') });
  earlier.addRecipe('2026-08-01', 'a.md', recipes);
  const plan = make();
  assert.throws(() => plan.applyUpdates({ '2026-08-01': ['b.md'] }, recipes), /90 days/);
  plan.applyUpdates(
    {
      '2026-12-31': ['b.md'], // recent past -> kept
      '2027-03-01': ['a.md'], // future -> kept
    },
    recipes,
  );
  const raw = plan.rawEntries();
  assert.equal(raw['2026-08-01'], undefined);
  assert.ok(raw['2026-12-31']);
  assert.ok(raw['2027-03-01']);

  writeFileSync(file, '{not valid json', 'utf8');
  const recovered = make();
  assert.match(recovered.error, /Restore/);
  assert.throws(() => recovered.addRecipe('2027-01-10', 'a.md', recipes), /Restore/);
  assert.equal(readFileSync(file, 'utf8'), '{not valid json');
});

test('explicit clears survive restart and stay scoped to the selected calendar', (t) => {
  const { file } = setup(t);
  const load = (entityId = 'calendar.meals') =>
    createMealplan({ file, entityId, now: () => new Date('2027-01-05T00:00:00Z') });
  const plan = load();
  const day = '2028-12-12';
  plan.addRecipe(day, 'a.md', recipes);
  plan.removeRecipe(day, 'a.md');
  assert.deepEqual(load().pendingClears(), [day]);
  assert.deepEqual(load('calendar.other').pendingClears(), []);
  load().acknowledge([day]);
  assert.deepEqual(load().pendingClears(), []);
});

test('stale replacements fail atomically and missing files can be kept or removed', (t) => {
  const { make } = setup(t);
  const plan = make();
  const day = '2027-01-05';
  plan.addRecipe(day, 'a.md', recipes);
  plan.addRecipe(day, 'b.md', recipes);
  assert.throws(() => plan.applyUpdates({ [day]: [] }, recipes, { [day]: ['a.md'] }), /changed/);
  plan.applyUpdates({ [day]: ['a.md', 'c.md'] }, recipes.slice(1), { [day]: ['a.md', 'b.md'] });
  assert.equal(plan.snapshot(recipes.slice(1)).entries[day][0].missing, true);
  plan.removeRecipe(day, 'a.md');
  assert.deepEqual(make().rawEntries()[day].map((r) => r.file), ['c.md']);
});

test('copy week merges the current destination in order and fails as a unit if a day is full', (t) => {
  const { make } = setup(t);
  const plan = make();
  const all = Array.from({ length: 13 }, (_, i) => ({ file: i + '.md', title: String(i) }));
  const start = '2027-01-04';
  plan.applyUpdates({ [start]: ['0.md', '1.md'], '2027-01-11': ['2.md', '0.md'] }, all);
  plan.copyWeek(start, all);
  assert.deepEqual(make().rawEntries()['2027-01-11'].map((r) => r.file), ['2.md', '0.md', '1.md']);
  plan.applyUpdates({
    [start]: ['4.md'], '2027-01-05': ['12.md'], '2027-01-12': all.slice(0, 12).map((r) => r.file),
  }, all);
  const before = plan.rawEntries();
  assert.throws(() => plan.copyWeek(start, all), /12/);
  assert.deepEqual(make().rawEntries(), before);
});

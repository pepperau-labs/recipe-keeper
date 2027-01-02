import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  symlinkSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cookbook } from '../src/server.js';
import { openFolder } from '../src/files.js';
import { parsePage, extractLocal, localModel, pageURL, publicAddress } from '../src/imports.js';

const sample = {
  title: 'Lemon slice',
  ingredients: ['½ cup coconut'],
  steps: ['Mix', 'Chill for 2 hours'],
  id: 'abcd1234'.repeat(4),
  notes: 'For Saturday\nWith tea',
  url: 'https://example.org/lemon',
};

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function start(t, directory, ingress = false) {
  const app = cookbook({ directory, ingress }).listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => app.close());
  return (route, body) =>
    fetch(
      'http://127.0.0.1:' + app.address().port + '/api/' + route,
      body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {},
    );
}

test('save retries produce one portable Markdown file, readable on a fresh start', async (t) => {
  const dir = temp(t),
    request = await start(t, dir);
  assert.equal((await request('recipes', sample)).status, 200);
  assert.equal((await request('recipes', sample)).status, 200);
  const files = readdirSync(dir);
  assert.deepEqual(files, ['Lemon slice - abcd1234.md']);
  const text = readFileSync(join(dir, files[0]), 'utf8');
  assert.match(text, /- ½ cup coconut/);
  assert.match(text, /2\. Chill for 2 hours/);
  const restored = temp(t);
  writeFileSync(join(restored, 'Family favourite.md'), text);
  const second = await start(t, restored);
  const { recipes } = await (await second('library')).json();
  assert.equal(recipes[0].notes, sample.notes);
  assert.deepEqual(recipes[0].steps, sample.steps);
  assert.equal(recipes[0].url, sample.url);
});

test('external edits win over stale saves and deletes, and external renames appear', async (t) => {
  const dir = temp(t),
    request = await start(t, dir);
  const recipe = await (await request('recipes', sample)).json();
  const file = join(dir, recipe.file);
  const changed = readFileSync(file, 'utf8').replace('½ cup', '1 cup');
  writeFileSync(file, changed);
  assert.equal((await request('recipes', recipe)).status, 409);
  assert.equal((await request('remove', recipe)).status, 409);
  assert.equal(readFileSync(file, 'utf8'), changed);
  renameSync(file, join(dir, 'New name.md'));
  const { recipes } = await (await request('library')).json();
  assert.equal(recipes[0].file, 'New name.md');
  assert.equal(recipes[0].ingredients[0], '1 cup coconut');
});

test('unrelated notes and symlinks are left alone, example is valid', (t) => {
  const dir = temp(t),
    folder = openFolder(dir);
  writeFileSync(join(dir, 'Other.md'), '# Other notes');
  writeFileSync(
    join(dir, 'Recipe.md'),
    readFileSync(new URL('../../examples/Lemon slice.md', import.meta.url)),
  );
  symlinkSync(join(dir, 'Recipe.md'), join(dir, 'Alias.md'));
  const result = folder.list();
  assert.deepEqual(result.skipped, ['Other.md']);
  assert.equal(result.recipes.length, 1);
  assert.equal(result.recipes[0].title, 'Lemon slice');
  assert.throws(() => folder.remove({ ...result.recipes[0], file: 'Alias.md' }));
  assert.throws(() => folder.save({ ...result.recipes[0], file: '../Recipe.md' }));
  assert.throws(() => folder.save({ ...sample, steps: [] }));
});

test('container rejects requests outside Ingress', async (t) => {
  const request = await start(t, temp(t), true);
  assert.equal((await request('library')).status, 403);
});

test('structured web import reads graph sections and keeps order', () => {
  const recipe = {
    '@type': ['Recipe'],
    name: 'Lemon slice',
    recipeIngredient: sample.ingredients,
    recipeInstructions: [
      { '@type': 'HowToSection', itemListElement: sample.steps.map((text) => ({ text })) },
    ],
  };
  const result = parsePage(
    '<script>ignore()</script><script type="application/ld+json">' +
      JSON.stringify({ '@graph': [recipe] }) +
      '</script><main>Visible text</main>',
  );
  assert.deepEqual(result, {
    title: sample.title,
    ingredients: sample.ingredients,
    steps: sample.steps,
    text: 'Visible text',
  });
});

test('website reader rejects internal URLs and non-public address records', async () => {
  for (const url of [
    'http://example.org',
    'https://127.0.0.1/',
    'https://[::1]/',
    'https://home.local:8123/',
  ]) {
    assert.throws(() => pageURL(url));
  }
  await assert.rejects(publicAddress('example.org', async () => [{ address: '192.168.1.2' }]));
});

test('local inference is opt-in and only uses the configured local endpoint', async () => {
  const config = { ollama_url: 'http://192.168.0.4:11434', ollama_model: 'vision' };
  assert.equal(localModel(config), null);
  config.ollama_local_only = true;
  assert.throws(() => localModel({ ...config, ollama_url: 'https://example.org' }));
  assert.throws(() => localModel({ ...config, ollama_model: 'hosted:cloud' }));
  const calls = [];
  const simulated = async (url, options) => {
    calls.push({ url: url.href, body: JSON.parse(options.body) });
    return Response.json({
      message: {
        content: JSON.stringify({
          title: sample.title,
          servings: null,
          ingredients: [
            { amount: '½', upper: null, unit: 'cup', item: 'coconut', note: null, uncertain: false },
          ],
          steps: sample.steps,
        }),
      },
    });
  };
  const input = { text: 'A recipe', images: [] };
  await assert.rejects(extractLocal(null, input, simulated));
  assert.deepEqual(calls, []);
  const draft = await extractLocal(localModel(config), input, simulated);
  assert.equal(calls[0].url, 'http://192.168.0.4:11434/api/chat');
  assert.equal(calls[0].body.format.properties.ingredients.items.type, 'object');
  assert.deepEqual(draft.ingredients, sample.ingredients);
});

test('optional integer servings round-trip alongside legacy recipes', (t) => {
  const dir = temp(t),
    folder = openFolder(dir);
  const original = folder.save(sample);
  assert.equal(original.servings, null);
  assert.deepEqual(original.photos, []);
  for (const servings of ['4', 0, -1, 1.5, 1001])
    assert.throws(() => folder.save({ ...original, servings }));
  const edited = folder.save({ ...original, servings: 4 });
  assert.match(readFileSync(join(dir, edited.file), 'utf8'), /Servings: 4/);
  assert.equal(openFolder(dir).list().recipes[0].servings, 4);
  assert.deepEqual(edited.ingredients, sample.ingredients);
});

test('invalid image inputs cannot write a file', async (t) => {
  const dir = temp(t);
  const request = await start(t, dir);
  for (const photos of [
    ['../recipe.md'],
    ['https://example.org/image.jpg'],
    [{ jpeg: 'AAAA' }],
    new Array(7).fill('bad'),
  ]) {
    assert.equal((await request('recipes', { ...sample, photos })).status, 400);
  }
  assert.deepEqual(readdirSync(dir), []);
});

test('a hand-linked picture in the recipe directory loads, while paths and symlinks do not', async (t) => {
  const dir = temp(t);
  const request = await start(t, dir);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvKJAAAAABJRU5ErkJggg==',
    'base64',
  );
  writeFileSync(join(dir, 'lemon.png'), png);
  symlinkSync(join(dir, 'lemon.png'), join(dir, 'link.png'));
  const content = readFileSync(new URL('../../examples/Lemon slice.md', import.meta.url), 'utf8');
  writeFileSync(
    join(dir, 'Recipe.md'),
    content.replace('## Ingredients', '![Recipe photo](lemon.png)\n\n## Ingredients'),
  );
  const { recipes } = await (await request('library')).json();
  assert.deepEqual(recipes[0].photos, ['lemon.png']);
  const image = await request('photos/lemon.png');
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png);
  for (const path of ['link.png', '..%2Flemon.png', 'Recipe.md'])
    assert.equal((await request('photos/' + path)).status, 404);
  assert.equal((await request('remove', recipes[0])).status, 200);
  assert.deepEqual(readFileSync(join(dir, 'lemon.png')), png);
});

test('invalid UTF-8 is skipped rather than silently rewritten during an edit', (t) => {
  const dir = temp(t);
  const book = openFolder(dir);
  const recipe = book.save(sample);
  const path = join(dir, recipe.file);
  const damaged = Buffer.concat([readFileSync(path), Buffer.from([0xff])]);
  writeFileSync(path, damaged);
  assert.deepEqual(book.list(), { recipes: [], skipped: [recipe.file] });
  assert.throws(() => book.save(recipe), /changed/);
  assert.deepEqual(readFileSync(path), damaged);
});

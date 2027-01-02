// Run inside the isolated test gateway at Supervisor's Ingress address.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://172.30.32.3:8099';
async function api(path, data, user = 'cook', expected = 200) {
  const response = await fetch(origin + '/api/' + path, {
    signal: AbortSignal.timeout(3000),
    ...(data && { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Remote-User-Id': user }, body: JSON.stringify(data) }),
  });
  assert.equal(response.status, expected, path);
  return response.json();
}

for (let attempt = 0; ; attempt++) {
  try {
    const response = await fetch(origin + '/', { signal: AbortSignal.timeout(1000) });
    assert.match(await response.text(), /src="\.\/app\.js"/);
    break;
  } catch (err) {
    if (attempt >= 30 || err.cause?.code !== 'ECONNREFUSED') throw err;
    await delay(250);
  }
}
for (const path of ['app.js', 'style.css', 'amounts.js', 'pdf.mjs', 'pdf.worker.mjs']) {
  const response = await fetch(origin + '/' + path);
  assert.equal(response.status, 200, path);
  assert.ok((await response.arrayBuffer()).byteLength);
}

const library = await api('library');
const plan = await api('mealplan');
assert.equal(library.sync.status, 'disabled');
assert.equal(plan.calendar.configured, false);
assert.equal(library.model, null);
if (process.argv[2] === 'fresh') {
  assert.equal(library.cloud, null);
  assert.deepEqual(library.warnings, []);
  assert.equal(library.count, 0);
  const recipe = await api('recipes', {
    title: 'Deployment test', ingredients: ['½ cup water'], steps: ['Pour.'], id: 'a'.repeat(32),
  });
  const result = await api('mealplan', { add: { date: plan.today, file: recipe.file } });
  assert.equal(result.added, true);
} else {
  assert.equal(library.count, 1);
  assert.deepEqual(library.recipes[0].ingredients, ['½ cup water']);
  assert.equal(Object.values(plan.entries)[0][0].file, library.recipes[0].file);
  assert.match(library.warnings.join(' '), /Ollama/);
  assert.match(library.warnings.join(' '), /UTC/);
  assert.equal(library.cloud.model, 'test');
  const draft = { text: 'Soup', draftId: 'b'.repeat(32) };
  await api('extract/cloud/preview', draft, '', 400);
  const preview = await api('extract/cloud/preview', draft);
  assert.ok(!JSON.stringify(preview).includes('fixture-only'));
  await api('extract/cloud/send', { ...draft, token: preview.token }, 'other-cook', 409);
}

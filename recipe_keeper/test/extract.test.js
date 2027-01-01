import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ExtractionError,
  EXTRACTION_SCHEMA,
  buildOpenAIPayload,
  normalizeExtraction,
  openaiProvider,
  parseOpenAIResponse,
} from '../src/extract.js';
import { parseIngredient, scaleIngredient } from '../public/amounts.js';

test('extraction JSON schema is strict OpenAI structured-output compatible', () => {
  function checkObject(node, path = 'root') {
    assert.equal(node.additionalProperties, false, path + ' additionalProperties');
    assert.deepEqual([...node.required].sort(), Object.keys(node.properties).sort(), path);
    for (const [key, value] of Object.entries(node.properties)) {
      if (value.type === 'object') checkObject(value, path + '.' + key);
      if (value.items?.type === 'object') checkObject(value.items, path + '.' + key + '[]');
    }
  }
  assert.equal(EXTRACTION_SCHEMA.type, 'object');
  checkObject(EXTRACTION_SCHEMA);
});

test('openaiProvider builds clean chat completions endpoints and enforces transport rules', () => {
  assert.equal(openaiProvider({ openai_base_url: '' }), null);
  assert.equal(openaiProvider({}), null);
  const cloud = openaiProvider({
    openai_base_url: 'https://api.openai.com/v1/',
    openai_api_key: 'test-key',
    openai_model: 'gpt-test',
  });
  assert.equal(cloud.endpoint, 'https://api.openai.com/v1/chat/completions');
  assert.equal(cloud.model, 'gpt-test');
  assert.equal(cloud.apiKey, 'test-key');
  assert.equal(
    openaiProvider({
      openai_base_url: 'https://api.openai.com/v1/chat/completions',
      openai_api_key: 'test-key',
      openai_model: 'gpt-test',
    }).endpoint,
    'https://api.openai.com/v1/chat/completions',
  );
  const local = openaiProvider({
    openai_base_url: 'http://192.168.1.50:11434/v1',
    openai_api_key: '',
    openai_model: 'local-model',
  });
  assert.equal(local.endpoint, 'http://192.168.1.50:11434/v1/chat/completions');
  assert.equal(local.apiKey, '');

  for (const bad of [
    { openai_base_url: 'http://api.openai.com/v1', openai_api_key: 'test-key', openai_model: 'm' },
    { openai_base_url: 'https://user:pass@example.com/v1', openai_api_key: 'test-key', openai_model: 'm' },
    { openai_base_url: 'https://api.openai.com/v1?x=1', openai_api_key: 'test-key', openai_model: 'm' },
    { openai_base_url: 'https://api.openai.com/v1', openai_api_key: '', openai_model: 'm' },
    { openai_base_url: 'https://api.openai.com/v1', openai_api_key: 'bad key', openai_model: 'm' },
    { openai_base_url: 'https://api.openai.com/v1', openai_api_key: 'test-key', openai_model: '' },
    { openai_base_url: 'http://10.10.1.30.evil.com/v1', openai_api_key: '', openai_model: 'm' },
  ]) {
    assert.throws(() => openaiProvider(bad), Error);
  }
});

test('buildOpenAIPayload sends exact model, messages, strict schema and never embeds API key', () => {
  const provider = openaiProvider({
    openai_base_url: 'https://api.openai.com/v1',
    openai_api_key: 'test-key',
    openai_model: 'gpt-test',
  });
  const textPayload = buildOpenAIPayload(provider, { text: 'Lemon slice\n200 g flour', images: [] });
  assert.equal(textPayload.model, 'gpt-test');
  assert.equal(textPayload.temperature, 0);
  assert.equal(textPayload.response_format.type, 'json_schema');
  assert.equal(textPayload.response_format.json_schema.strict, true);
  assert.deepEqual(textPayload.response_format.json_schema.schema, EXTRACTION_SCHEMA);
  const userText = textPayload.messages.at(-1);
  assert.equal(userText.role, 'user');
  assert.equal(typeof userText.content, 'string');
  assert.ok(userText.content.includes('200 g flour'));
  assert.ok(!JSON.stringify(textPayload).includes('test-key'));

  const vision = buildOpenAIPayload(provider, { text: '', images: ['/9j/abcd', '/9j/efgh'] });
  const parts = vision.messages.at(-1).content;
  assert.ok(Array.isArray(parts));
  assert.equal(parts[0].type, 'text');
  assert.deepEqual(parts[1], {
    type: 'image_url',
    image_url: { url: 'data:image/jpeg;base64,/9j/abcd' },
  });
  assert.equal(parts.length, 3);
});

test('structured model ingredients format to clean Markdown that scales only when certain', () => {
  const draft = normalizeExtraction({
    title: 'Cake',
    servings: 4,
    ingredients: [
      { amount: '200', upper: null, unit: 'g', item: 'plain flour', note: 'sifted', uncertain: false },
      { amount: '1/2', upper: null, unit: 'cup', item: 'coconut', note: null, uncertain: false },
      { amount: '200', upper: '300', unit: 'g', item: 'sugar', note: ', caster', uncertain: false },
      { amount: '2', upper: null, unit: null, item: 'eggs', note: null, uncertain: false },
      { amount: '100', upper: null, unit: 'ml', item: 'milk', note: null, uncertain: true },
      { amount: 'half-ish', upper: null, unit: 'cup', item: 'water', note: null, uncertain: false },
      '100 g butter',
    ],
    steps: ['Mix well.\n', ' Bake at 180 °C. '],
  });
  assert.equal(draft.title, 'Cake');
  assert.equal(draft.servings, 4);
  assert.deepEqual(draft.ingredients, [
    '200 g plain flour, sifted',
    '1/2 cup coconut',
    '200–300 g sugar, caster',
    '2 eggs',
    '[?] 100 ml milk',
    '[?] half-ish cup water',
    '100 g butter',
  ]);
  assert.deepEqual(draft.steps, ['Mix well.', 'Bake at 180 °C.']);
  for (const line of draft.ingredients.slice(0, 4)) {
    assert.ok(parseIngredient(line).quantity, line);
  }
  for (const line of draft.ingredients.slice(4, 6)) {
    assert.equal(parseIngredient(line).quantity, null, line);
    assert.equal(scaleIngredient(parseIngredient(line), 3, 1), line);
  }
  assert.equal(draft.ingredients[2].includes(', caster, '), false);
});

test('normalizeExtraction validates structure and serving bounds without silent truncation', () => {
  for (const bad of [
    null,
    { title: 5, ingredients: [], steps: [] },
    { title: 'x', ingredients: 'flour', steps: [] },
    { title: 'x', ingredients: [], steps: [42] },
    { title: 'x', ingredients: new Array(301).fill('flour'), steps: [] },
  ]) {
    assert.throws(() => normalizeExtraction(bad), ExtractionError);
  }
  for (const servings of [0, -2, 1.5, 1001, '4']) {
    assert.equal(
      normalizeExtraction({ title: 'x', servings, ingredients: ['flour'], steps: ['mix'] }).servings,
      null,
    );
  }
});

test('parseOpenAIResponse handles content strings, fenced JSON and content-part arrays', () => {
  const body = {
    title: 'Soup',
    servings: null,
    ingredients: [{ amount: '2', upper: null, unit: null, item: 'carrots', note: null, uncertain: false }],
    steps: ['Simmer.'],
  };
  for (const content of [JSON.stringify(body), '```json\n' + JSON.stringify(body) + '\n```']) {
    const draft = parseOpenAIResponse({ choices: [{ message: { content } }] });
    assert.equal(draft.title, 'Soup');
    assert.deepEqual(draft.ingredients, ['2 carrots']);
  }
  assert.equal(
    parseOpenAIResponse({ choices: [{ message: { content: [{ type: 'text', text: JSON.stringify(body) }] } }] })
      .title,
    'Soup',
  );
  for (const bad of [{}, { choices: [] }, { choices: [{ message: { content: 'not json' } }] }]) {
    assert.throws(() => parseOpenAIResponse(bad), ExtractionError);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConsentStore } from '../src/consent.js';
import { cookbook } from '../src/server.js';

const structuredBody = {
  title: 'Cloud soup',
  servings: 4,
  ingredients: [{ amount: '300', upper: null, unit: 'g', item: 'carrot', note: null, uncertain: false }],
  steps: ['Chop.', 'Simmer.'],
};

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'recipe-cloud-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function startServer(t, options) {
  const server = cookbook({ directory: tempDir(t), ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return async (route, body, user) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(user && { 'X-Remote-User-Id': user }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    return { status: response.status, data, raw: JSON.stringify(data) };
  };
}

const cloud = {
  endpoint: 'https://api.example.com/v1/chat/completions',
  model: 'gpt-test',
  apiKey: 'test-key',
  local: false,
};

test('consent tokens are single-use, hash-bound, expiring and cancellable', () => {
  let now = 1000;
  const store = createConsentStore({ ttlMs: 100, now: () => now });
  const a = store.prepare('hash-a');
  assert.equal(store.consume(a.token, 'hash-a'), true);
  assert.equal(store.consume(a.token, 'hash-a'), false, 'replay rejected');

  const b = store.prepare('hash-b');
  assert.equal(store.consume(b.token, 'wrong-hash'), false, 'payload change rejected');
  assert.equal(store.consume(b.token, 'hash-b'), false, 'mismatched grant is consumed');

  const c = store.prepare('hash-c');
  now += 101;
  assert.equal(store.consume(c.token, 'hash-c'), false, 'expired token rejected');

  now = 2000;
  const d = store.prepare('hash-d');
  store.cancel(d.token);
  assert.equal(store.consume(d.token, 'hash-d'), false, 'cancelled token rejected');
});

test('cloud preview and decline make zero upstream requests and never expose API key', async (t) => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    return Response.json({ choices: [{ message: { content: JSON.stringify(structuredBody) } }] });
  };
  const api = await startServer(t, { cloud, cloudRequest: request });
  const library = await api('library');
  assert.equal(library.status, 200);
  assert.deepEqual(library.data.cloud, { provider: 'OpenAI-compatible', model: 'gpt-test' });
  assert.ok(!library.raw.includes('test-key'));

  const source = { text: 'Soup\n300 g carrot', images: [] };
  const preview = await api('extract/cloud/preview', source);
  assert.equal(preview.status, 200, preview.raw);
  assert.equal(preview.data.provider, 'OpenAI-compatible');
  assert.equal(preview.data.model, 'gpt-test');
  assert.equal(preview.data.endpoint, cloud.endpoint);
  assert.ok(preview.data.token && preview.data.payload);
  assert.equal(calls.length, 0, 'preview must not call upstream');
  assert.ok(!preview.raw.includes('test-key'), 'preview response must not leak API key');

  const cancel = await api('extract/cloud/cancel', { token: preview.data.token });
  assert.equal(cancel.status, 200);
  const send = await api('extract/cloud/send', { token: preview.data.token, ...source });
  assert.equal(send.status, 409);
  assert.equal(calls.length, 0, 'declined token must never call upstream');
});

test('approved Send once sends exact previewed payload once and blocks replay and payload changes', async (t) => {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    return Response.json({ choices: [{ message: { content: JSON.stringify(structuredBody) } }] });
  };
  const api = await startServer(t, { cloud, cloudRequest: request });

  const first = await api('extract/cloud/preview', { text: 'Recipe A', images: [] });
  const changed = await api('extract/cloud/send', { token: first.data.token, text: 'Recipe B', images: [] });
  assert.equal(changed.status, 409);
  assert.equal(calls.length, 0, 'payload change must not reach upstream');

  const second = await api('extract/cloud/preview', { text: 'Recipe A', images: [] });
  const sent = await api('extract/cloud/send', { token: second.data.token, text: 'Recipe A', images: [] });
  assert.equal(sent.status, 200, sent.raw);
  assert.equal(sent.data.title, 'Cloud soup');
  assert.deepEqual(sent.data.ingredients, ['300 g carrot']);
  assert.equal(sent.data.servings, 4);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, cloud.endpoint);
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-key');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.body, JSON.stringify(second.data.payload));

  const replay = await api('extract/cloud/send', { token: second.data.token, text: 'Recipe A', images: [] });
  assert.equal(replay.status, 409);
  assert.equal(calls.length, 1, 'replay must not call upstream again');
});

test('upstream failure consumes the token so silent retries cannot run', async (t) => {
  let calls = 0;
  const request = async () => {
    calls++;
    throw new Error('simulated timeout');
  };
  const api = await startServer(t, { cloud, cloudRequest: request });
  const preview = await api('extract/cloud/preview', { text: 'Recipe A', images: [] });
  const failed = await api('extract/cloud/send', { token: preview.data.token, text: 'Recipe A', images: [] });
  assert.equal(failed.status, 502);
  assert.equal(calls, 1);
  const retry = await api('extract/cloud/send', { token: preview.data.token, text: 'Recipe A', images: [] });
  assert.equal(retry.status, 409);
  assert.equal(calls, 1, 'silent retry after failure is blocked');
});

test('unconfigured provider and invalid source never reach upstream', async (t) => {
  let calls = 0;
  const request = async () => {
    calls++;
    return Response.json({});
  };
  const missing = await startServer(t, { cloud: null, cloudError: null, cloudRequest: request });
  assert.equal((await missing('extract/cloud/preview', { text: 'x', images: [] })).status, 400);

  const api = await startServer(t, { cloud, cloudRequest: request });
  for (const bad of [
    { text: 'x', images: ['not-base64-jpeg'] },
    { text: 'x'.repeat(24001), images: [] },
    { text: '', images: [] },
    { text: 'x', images: ['/9j/1', '/9j/2', '/9j/3', '/9j/4', '/9j/5', '/9j/6'] },
  ]) {
    assert.equal((await api('extract/cloud/preview', bad)).status, 400);
  }
  assert.equal(calls, 0);
});

test('one-time approvals stay with the same user, import and provider', async (t) => {
  const calls = [];
  const provider = { ...cloud };
  const api = await startServer(t, {
    cloud: provider,
    cloudRequest: async (url, options) => {
      calls.push(options.body);
      return Response.json({ choices: [{ message: { content: JSON.stringify(structuredBody) } }] });
    },
  });
  const source = { draftId: 'a'.repeat(32), text: 'Soup recipe', images: [] };
  const preview = async () => (await api('extract/cloud/preview', source, 'cook-one')).data.token;
  const send = (token, user, change) => api('extract/cloud/send', { token, ...source, ...change }, user);
  assert.equal((await send(await preview(), 'cook-two')).status, 409);
  assert.equal((await send(await preview(), 'cook-one', { draftId: 'b'.repeat(32) })).status, 409);
  const token = await preview();
  provider.model = 'different-model';
  assert.equal((await send(token, 'cook-one')).status, 409);
  assert.equal(calls.length, 0);
  assert.equal((await send(await preview(), 'cook-one')).status, 200);
  assert.equal(calls.length, 1);
  assert.ok(!calls[0].includes(source.draftId) && !calls[0].includes('cook-one'));
});

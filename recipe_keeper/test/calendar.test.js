import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarSync, MARKER, wsTransport } from '../src/calendar.js';

function memoryTransport(initial = []) {
  let events = initial.map((e) => ({ ...e }));
  const calls = [];
  return {
    calls,
    events: () => events,
    async list(entityId, startIso, endIso) {
      calls.push({ op: 'list', entityId, startIso, endIso });
      return events;
    },
    async apply(entityId, { deleteUids, create, update }) {
      calls.push({ op: 'apply', entityId, deleteUids, create, update });
      for (const { uid, event } of update)
        Object.assign(events.find((e) => e.uid === uid), {
          summary: event.summary, description: event.description, end: { date: event.dtend },
        });
      events = events.filter((e) => !deleteUids.includes(e.uid));
      for (const ev of create)
        events.push({
          uid: 'uid-' + events.length + '-' + ev.dtstart,
          summary: ev.summary,
          description: ev.description,
          start: { date: ev.dtstart },
          end: { date: ev.dtend },
        });
    },
  };
}

const planEntries = {
  '2027-01-05': [
    { file: 'miso.md', title: 'Miso ramen', servings: 6 },
    { file: 'dal.md', title: "Seema's Dal" },
  ],
  '2027-01-07': [{ file: 'rendang.md', title: 'Beef Rendang', servings: 4 }],
};

test('calendar sync creates one all-day event per planned date and is idempotent', async () => {
  const t = memoryTransport();
  const sync = createCalendarSync({
    entityId: 'calendar.recipe_keeper_food',
    transport: t,
    now: () => new Date('2027-01-04T00:00:00Z'),
  });
  const r1 = await sync.sync(planEntries);
  assert.equal(r1.created, 2);
  assert.equal(r1.deleted, 0);
  const createdEvents = t.events();
  assert.equal(createdEvents.length, 2);
  const tue = createdEvents.find((e) => e.start?.date === '2027-01-05');
  assert.equal(tue.end.date, '2027-01-06'); // exclusive next-day end for all-day
  assert.equal(tue.summary, "Miso ramen + Seema's Dal");
  assert.ok(tue.description.startsWith(MARKER));
  assert.ok(tue.description.includes('Miso ramen (6 servings)'));
  assert.ok(!JSON.stringify(tue).includes('.md'), 'no filenames leaked into calendar description');

  const r2 = await sync.sync(planEntries);
  assert.equal(r2.created, 0);
  assert.equal(r2.deleted, 0);
  assert.ok(!t.calls.some((c) => c.op === 'apply' && c.deleteUids.length === 0 && c.create.length === 0), 'no-op sync opens no write session');
});

test('calendar sync diffs updates, clears removed days and never touches manual user events', async () => {
  const manual = {
    uid: 'manual-1',
    summary: 'Family BBQ',
    description: MARKER + ' Bring salad',
    start: { date: '2027-01-05' },
    end: { date: '2027-01-06' },
  };
  const t = memoryTransport([manual]);
  const sync = createCalendarSync({ entityId: 'calendar.food', transport: t, now: () => new Date('2027-01-04T00:00:00Z') });
  await sync.sync(planEntries);
  assert.equal(t.events().length, 3); // 1 manual + 2 planned

  // Edit Tue (add recipe), clear Thu
  const edited = {
    '2027-01-05': [
      { file: 'miso.md', title: 'Miso ramen', servings: 6 },
      { file: 'dal.md', title: "Seema's Dal" },
      { file: 'bread.md', title: 'Focaccia' },
    ],
  };
  const res = await sync.sync(edited, ['2027-01-07']);
  assert.equal(res.deleted, 1);
  assert.equal(res.updated, 1);
  assert.equal(res.created, 0);
  const now = t.events();
  assert.ok(now.some((e) => e.uid === 'manual-1'), 'manual event on same calendar untouched');
  assert.ok(now.some((e) => e.summary && e.summary.includes('Focaccia')));
  assert.ok(!now.some((e) => e.summary === 'Beef Rendang'));

  // A fresh install or a missing plan is never an instruction to wipe the calendar.
  await sync.sync({});
  assert.equal(t.events().length, 2);
  await sync.sync({}, ['2027-01-05']);
  assert.deepEqual(t.events().map((e) => e.uid), ['manual-1']);
});

test('wsTransport lists over HTTP proxy and performs delete/create over one WS session', async () => {
  const messages = [];
  let closed = false;
  const handlers = {};
  class FakeWS {
    constructor(url) {
      this.url = url;
      setTimeout(() => handlers.message && handlers.message({ data: JSON.stringify({ type: 'auth_required' }) }), 0);
    }
    addEventListener(ev, fn) {
      handlers[ev] = fn;
    }
    send(raw) {
      const msg = JSON.parse(raw);
      messages.push(msg);
      if (msg.type === 'auth') {
        assert.equal(msg.access_token, 'tok-secret');
        setTimeout(() => handlers.message({ data: JSON.stringify({ type: 'auth_ok' }) }), 0);
      } else {
        setTimeout(() => handlers.message({ data: JSON.stringify({ id: msg.id, type: 'result', success: true, result: null }) }), 0);
      }
    }
    close() {
      closed = true;
    }
  }
  const fetchCalls = [];
  const fakeFetch = async (url, opts) => {
    fetchCalls.push({ url, headers: opts.headers });
    return new Response(
      JSON.stringify([
        { uid: 'u1', summary: 'Old', description: MARKER + '\nold', start: { date: '2027-01-05' }, end: { date: '2027-01-06' } },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const transport = wsTransport({
    token: 'tok-secret',
    WebSocketImpl: FakeWS,
    fetchImpl: fakeFetch,
    wsUrl: 'ws://supervisor/core/websocket',
    httpUrl: 'http://supervisor/core/api',
  });
  const listed = await transport.list('calendar.food', '2027-01-01T00:00:00Z', '2027-01-31T00:00:00Z');
  assert.equal(listed[0].uid, 'u1');
  assert.ok(fetchCalls[0].url.startsWith('http://supervisor/core/api/calendars/calendar.food?start='));
  assert.equal(fetchCalls[0].headers.Authorization, 'Bearer tok-secret');

  await transport.apply('calendar.food', {
    deleteUids: ['u1'],
    update: [{ uid: 'u2', event: { dtstart: '2027-01-06', dtend: '2027-01-07', summary: 'Rice' } }],
    create: [{ dtstart: '2027-01-05', dtend: '2027-01-06', summary: 'Dal', description: MARKER }],
  });
  assert.ok(messages.some((m) => m.type === 'calendar/event/delete' && m.entity_id === 'calendar.food' && m.uid === 'u1'));
  assert.ok(messages.some((m) => m.type === 'calendar/event/update' && m.uid === 'u2' && m.event.summary === 'Rice'));
  const created = messages.find((m) => m.type === 'calendar/event/create');
  assert.equal(created.entity_id, 'calendar.food');
  assert.deepEqual(created.event, {
    dtstart: '2027-01-05',
    dtend: '2027-01-06',
    summary: 'Dal',
    description: MARKER,
  });
  assert.equal(closed, true, 'WS session closed after batch');
  assert.ok(!fetchCalls[0].url.includes('tok-secret'), 'token never placed in URL');
  assert.ok(!messages.some((m) => m.type !== 'auth' && JSON.stringify(m).includes('tok-secret')));
});

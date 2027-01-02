import WebSocket from 'ws';
import { isIsoDate, shiftDays } from './mealplan.js';

export const MARKER = '[Recipe Keeper]';
const DEFAULT_ENTITY = 'calendar.recipe_keeper_food';

const signature = MARKER + '\nPlanned in Recipe Keeper\n\n';

export function desiredEvents(entries) {
  const map = new Map();
  for (const [date, items] of Object.entries(entries || {})) {
    if (!isIsoDate(date) || !Array.isArray(items) || !items.length) continue;
    const summary = items
      .map((x) => String(x.title || 'Recipe'))
      .join(' + ')
      .slice(0, 240);
    const lines = items.map(
      (x) => '- ' + String(x.title || 'Recipe') + (x.servings ? ' (' + x.servings + ' servings)' : ''),
    );
    map.set(date, {
      dtstart: date,
      dtend: shiftDays(date, 1),
      summary,
      description: signature + lines.join('\n'),
    });
  }
  return map;
}

export function createCalendarSync({
  entityId = DEFAULT_ENTITY,
  token = process.env.SUPERVISOR_TOKEN,
  transport,
} = {}) {
  const t = transport || wsTransport({ token });
  const id = entityId || DEFAULT_ENTITY;

  async function sync(entries, cleared = []) {
    const desired = desiredEvents(entries);
    const dates = [...new Set([...desired.keys(), ...cleared])].sort();
    const deleteUids = [];
    const create = [];
    const update = [];
    if (dates.length) {
      const start = shiftDays(dates[0], -2) + 'T00:00:00Z';
      const end = shiftDays(dates.at(-1), 2) + 'T00:00:00Z';
      const listed = await t.list(id, start, end);
      if (!Array.isArray(listed)) throw new Error('Unexpected Home Assistant calendar response.');
      const byDate = new Map();
      for (const event of listed) {
        // A marker pasted into a personal event is not permission to delete it.
        const date = event?.start?.date;
        if (!isIsoDate(date) || !event.description?.startsWith(signature) ||
            event.rrule || event.recurrence_id) continue;
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(event);
      }
      for (const date of dates) {
        const existing = byDate.get(date) || [];
        if (existing.some((event) => !event.uid))
          throw new Error('Home Assistant returned a menu event without an ID.');
        const want = desired.get(date);
        if (want) {
          const current = existing.shift();
          if (!current) create.push(want);
          else if (current.summary !== want.summary || current.description !== want.description ||
                   current.end?.date !== want.dtend)
            update.push({ uid: current.uid, event: want });
        }
        deleteUids.push(...existing.map((event) => event.uid));
      }
      if (deleteUids.length || create.length || update.length)
        await t.apply(id, { deleteUids, create, update });
    }
    return { created: create.length, updated: update.length, deleted: deleteUids.length, entityId: id };
  }

  return { sync, entityId: id };
}

export function wsTransport({
  token = process.env.SUPERVISOR_TOKEN,
  WebSocketImpl = WebSocket,
  fetchImpl = fetch,
  wsUrl = 'ws://supervisor/core/websocket',
  httpUrl = 'http://supervisor/core/api',
  timeoutMs = 8000,
} = {}) {
  async function list(entityId, startIso, endIso) {
    const url =
      httpUrl +
      '/calendars/' +
      encodeURIComponent(entityId) +
      '?start=' +
      encodeURIComponent(startIso) +
      '&end=' +
      encodeURIComponent(endIso);
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: token ? { Authorization: 'Bearer ' + token } : {},
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error('Home Assistant calendar read failed (HTTP ' + res.status + ').');
    return res.json();
  }

  function apply(entityId, { deleteUids, create, update = [] }) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let authed = false;
      let nextId = 1;
      const pending = new Map();
      const ws = new WebSocketImpl(wsUrl);

      const finish = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {}
        if (err) reject(err);
        else resolve({ deleted: deleteUids.length, created: create.length });
      };
      const timer = setTimeout(() => finish(new Error('Home Assistant calendar sync timed out.')), timeoutMs);

      ws.addEventListener('message', (ev) => {
        if (settled) return;
        let msg;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.type === 'auth_required') {
          ws.send(JSON.stringify({ type: 'auth', access_token: token }));
          return;
        }
        if (msg.type === 'auth_invalid') {
          finish(new Error('Home Assistant calendar authentication failed.'));
          return;
        }
        if (msg.type === 'auth_ok' && !authed) {
          authed = true;
          runBatch().catch(finish);
          return;
        }
        if (msg.type === 'result' && pending.has(msg.id)) {
          const { res, rej } = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.success === false) rej(new Error(msg.error?.message || 'Calendar command failed.'));
          else res(msg.result);
        }
      });
      ws.addEventListener('error', () => finish(new Error('Home Assistant WebSocket unavailable.')));
      ws.addEventListener('close', () => {
        finish(new Error('Home Assistant closed the calendar connection.'));
      });

      function sendCmd(cmd) {
        return new Promise((res, rej) => {
          if (settled) return rej(new Error('Calendar connection closed.'));
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ ...cmd, id }));
        });
      }

      async function runBatch() {
        // Local Calendar writes share a file. Wait for each command before the next.
        for (const { uid, event } of update)
          await sendCmd({ type: 'calendar/event/update', entity_id: entityId, uid, event });
        for (const event of create)
          await sendCmd({ type: 'calendar/event/create', entity_id: entityId, event });
        for (const uid of deleteUids)
          await sendCmd({ type: 'calendar/event/delete', entity_id: entityId, uid });
        finish();
      }
    });
  }

  return { list, apply };
}

// One writer per calendar. An edit during a pass requests a fresh snapshot
// after that pass finishes, even when the first attempt failed.
export function calendarWorker(calendar, plan, recipes, interval = 300000) {
  let state = {
    configured: !!calendar,
    entityId: calendar?.entityId ?? null,
    status: calendar ? 'idle' : 'local',
    lastSuccess: null,
    message: '',
  };
  let running = false;
  let pending = false;
  let stopped = false;

  async function schedule() {
    if (!calendar || stopped || plan.error) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    do {
      pending = false;
      state = { ...state, status: 'syncing', message: '' };
      try {
        const cleared = plan.pendingClears();
        await calendar.sync(plan.snapshot(recipes()).entries, cleared);
        if (!pending) plan.acknowledge(cleared);
        state = { ...state, status: 'synced', lastSuccess: new Date().toISOString() };
      } catch (err) {
        state = { ...state, status: 'error', message: err?.message || 'Calendar sync failed.' };
      }
    } while (pending && !stopped);
    running = false;
  }

  const timer = calendar && !plan.error ? setInterval(schedule, interval) : null;
  timer?.unref();
  return {
    schedule,
    status: () => state,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

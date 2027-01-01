import WebSocket from 'ws';
import { isIsoDate, shiftDays, todayInZone } from './mealplan.js';

export const MARKER = '[Recipe Keeper]';
const DEFAULT_ENTITY = 'calendar.recipe_keeper_food';

function eventDate(ev) {
  const s = ev?.start;
  if (s && typeof s === 'object' && typeof s.date === 'string') return s.date;
  if (typeof s === 'string') return s.slice(0, 10);
  if (typeof ev?.dtstart === 'string') return ev.dtstart.slice(0, 10);
  return null;
}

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
      description: MARKER + '\nPlanned in Recipe Keeper\n\n' + lines.join('\n'),
    });
  }
  return map;
}

export function createCalendarSync({
  entityId = DEFAULT_ENTITY,
  token = process.env.SUPERVISOR_TOKEN,
  transport,
  timeZone = 'UTC',
  now = () => new Date(),
} = {}) {
  const t = transport || wsTransport({ token });
  const id = entityId || DEFAULT_ENTITY;

  async function sync(entries) {
    const desired = desiredEvents(entries);
    const dates = [...desired.keys()].sort();
    const today = todayInZone(timeZone, now());
    let minDate = dates.length ? dates[0] : shiftDays(today, -14);
    let maxDate = dates.length ? dates[dates.length - 1] : shiftDays(today, 45);
    if (shiftDays(today, -30) < minDate) minDate = shiftDays(today, -30);
    if (shiftDays(today, 90) > maxDate) maxDate = shiftDays(today, 90);
    const winStart = shiftDays(minDate, -2) + 'T00:00:00Z';
    const winEnd = shiftDays(maxDate, 2) + 'T00:00:00Z';

    const listed = await t.list(id, winStart, winEnd);
    const managed = (Array.isArray(listed) ? listed : []).filter(
      (ev) => typeof ev?.description === 'string' && ev.description.startsWith(MARKER),
    );

    const byDate = new Map();
    const orphanUids = [];
    for (const ev of managed) {
      const d = eventDate(ev);
      if (!d) {
        if (ev.uid) orphanUids.push(ev.uid);
        continue;
      }
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(ev);
    }

    const deleteUids = [...orphanUids];
    const create = [];
    const allDates = new Set([...byDate.keys(), ...desired.keys()]);
    for (const date of [...allDates].sort()) {
      const ex = byDate.get(date) || [];
      const want = desired.get(date);
      if (want && ex.length === 1 && ex[0].summary === want.summary && ex[0].description === want.description) {
        continue;
      }
      for (const e of ex) if (e.uid) deleteUids.push(e.uid);
      if (want) create.push(want);
    }

    if (deleteUids.length || create.length) {
      await t.apply(id, { deleteUids, create });
    }
    return { created: create.length, deleted: deleteUids.length, entityId: id };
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
    const body = await res.json();
    return Array.isArray(body) ? body : [];
  }

  function apply(entityId, { deleteUids, create }) {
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
        if (msg.type === 'auth_ok') {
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
        if (!settled && !authed) finish(new Error('Home Assistant WebSocket closed before authentication.'));
      });

      function sendCmd(cmd) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ ...cmd, id }));
        });
      }

      async function runBatch() {
        if (!deleteUids.length && !create.length) {
          finish();
          return;
        }
        await Promise.all(deleteUids.map((uid) => sendCmd({ type: 'calendar/event/delete', entity_id: entityId, uid })));
        await Promise.all(
          create.map((ev) =>
            sendCmd({
              type: 'calendar/event/create',
              entity_id: entityId,
              event: {
                dtstart: ev.dtstart,
                dtend: ev.dtend,
                summary: ev.summary,
                description: ev.description,
              },
            }),
          ),
        );
        finish();
      }
    });
  }

  return { list, apply };
}

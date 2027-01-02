import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Conflict } from './files.js';
import { InputError } from './imports.js';

const MAX_RECIPES_PER_DAY = 12;

export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const y = Number(value.slice(0, 4));
  const m = Number(value.slice(5, 7));
  const d = Number(value.slice(8, 10));
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function shiftDays(iso, days) {
  const dt = new Date(iso + 'T00:00:00Z');
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function mondayOfWeek(iso) {
  if (!isIsoDate(iso)) throw new InputError('Invalid calendar date.');
  const dow = new Date(iso + 'T00:00:00Z').getUTCDay();
  return shiftDays(iso, -((dow + 6) % 7));
}

export function todayInZone(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function weekDatesISO(timeZone, now = new Date()) {
  const mon = mondayOfWeek(todayInZone(timeZone, now));
  return Array.from({ length: 7 }, (_, i) => shiftDays(mon, i));
}

function cloneEntries(entries) {
  return Object.fromEntries(Object.entries(entries).map(([d, arr]) => [d, arr.map((x) => ({ ...x }))]));
}

function readState(file) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  if (raw?.version !== 1 || !raw.entries || typeof raw.entries !== 'object' || Array.isArray(raw.entries))
    throw new Error('Invalid planner format.');
  for (const [date, items] of Object.entries(raw.entries)) {
    if (!isIsoDate(date) || !Array.isArray(items) || items.length > MAX_RECIPES_PER_DAY ||
        items.some((item) => typeof item?.file !== 'string' || !item.file || typeof item.title !== 'string') ||
        new Set(items.map((item) => item.file)).size !== items.length)
      throw new Error('Invalid planner entry.');
  }
  if (raw.cleared !== undefined && (!Array.isArray(raw.cleared) || !raw.cleared.every(isIsoDate)))
    throw new Error('Invalid calendar changes.');
  return raw;
}

export function createMealplan({ file, timeZone = 'Australia/Sydney', now = () => new Date(), entityId }) {
  let entries = {};
  let cleared = [];
  let error = '';
  try {
    const stored = readState(file);
    entries = stored.entries;
    if (entityId && stored.entityId === entityId) cleared = stored.cleared || [];
  } catch (err) {
    if (err.code !== 'ENOENT')
      error = 'Cannot read mealplan.json. Restore the planner file and restart Recipe Keeper. Calendar sync is paused.';
  }

  function persist(next, removals) {
    if (error) throw new InputError(error);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    const state = { version: 1, entries: next, entityId, cleared: removals };
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600, flush: true });
    renameSync(tmp, file);
    entries = next;
    cleared = removals;
  }

  // Record explicit removals with the edit so an offline clear survives a restart.
  // Never interpret a missing file, a different calendar or age-based pruning as a clear.
  function acknowledge(removals) {
    if (removals.length) persist(entries, cleared.filter((date) => !removals.includes(date)));
  }

  function rawEntries() {
    return cloneEntries(entries);
  }

  const cutoffDate = () => shiftDays(todayInZone(timeZone, now()), -90);
  function pruneAndPersist(next) {
    const cutoff = cutoffDate();
    for (const date of Object.keys(next)) {
      if (date < cutoff) delete next[date];
    }
    const removals = new Set(cleared);
    if (entityId) {
      for (const date of Object.keys(entries)) {
        if (date >= cutoff && !next[date]) removals.add(date);
      }
      for (const date of Object.keys(next)) removals.delete(date);
    }
    persist(next, [...removals]);
  }

  function addRecipe(date, file, recipes) {
    if (!isIsoDate(date) || date < cutoffDate()) throw new InputError('Choose a valid planner date.');
    const recipe = recipes.find((r) => r.file === file);
    if (!recipe) throw new InputError('Recipe is not in the cookbook.');
    const day = entries[date] || [];
    if (day.some((item) => item.file === file)) return false;
    if (day.length >= MAX_RECIPES_PER_DAY) {
      throw new InputError('Each day can hold up to ' + MAX_RECIPES_PER_DAY + ' recipes.');
    }
    pruneAndPersist({ ...entries, [date]: [...day, { file, title: recipe.title }] });
    return true;
  }

  function removeRecipe(date, file) {
    if (!isIsoDate(date) || date < cutoffDate() || typeof file !== 'string')
      throw new InputError('Choose a valid planner date and recipe.');
    const day = entries[date] || [];
    const remaining = day.filter((item) => item.file !== file);
    if (remaining.length === day.length) return false;
    const next = { ...entries, [date]: remaining };
    if (!remaining.length) delete next[date];
    pruneAndPersist(next);
    return true;
  }

  function applyUpdates(updates, recipes, expected) {
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      throw new InputError('Send an object of dates to recipe lists.');
    }
    const dates = Object.keys(updates);
    if (!dates.length || dates.length > 40) throw new InputError('Update between 1 and 40 days at a time.');
    const byFile = new Map(recipes.map((r) => [r.file, r]));
    const next = cloneEntries(entries);
    const cutoff = cutoffDate();
    for (const date of dates) {
      if (!isIsoDate(date)) throw new InputError('Use calendar dates in YYYY-MM-DD format.');
      if (date < cutoff) throw new InputError('Choose a date within the last 90 days or in the future.');
      const previous = new Map((entries[date] || []).map((item) => [item.file, item]));
      if (expected !== undefined && JSON.stringify(expected?.[date]) !== JSON.stringify([...previous.keys()]))
        throw new Conflict('The menu for ' + date + ' changed. Review the latest choices and try again.');
      const list = updates[date];
      if (!Array.isArray(list) || list.length > MAX_RECIPES_PER_DAY) {
        throw new InputError('Each day needs a list of up to ' + MAX_RECIPES_PER_DAY + ' recipes.');
      }
      const clean = [];
      const seen = new Set();
      for (const f of list) {
        const recipe = byFile.get(f) || previous.get(f);
        if (!recipe) throw new InputError('Recipe is not in the cookbook.');
        if (seen.has(f)) continue;
        seen.add(f);
        clean.push({ file: f, title: recipe.title });
      }
      if (clean.length) next[date] = clean;
      else delete next[date];
    }

    pruneAndPersist(next);
    return rawEntries();
  }

  function copyWeek(start, recipes) {
    if (mondayOfWeek(start) !== start) throw new InputError('Choose a week starting on Monday.');
    const updates = {};
    for (let i = 0; i < 7; i++) {
      const source = entries[shiftDays(start, i)] || [];
      if (!source.length) continue;
      const dest = shiftDays(start, i + 7);
      const items = [...(entries[dest] || []), ...source];
      updates[dest] = [...new Set(items.map((item) => item.file))];
    }
    if (!Object.keys(updates).length) throw new InputError('Add recipes before copying this week.');
    applyUpdates(updates, recipes);
  }

  function snapshot(recipes) {
    const byFile = new Map(recipes.map((r) => [r.file, r]));
    const enriched = {};
    for (const date of Object.keys(entries).sort()) {
      enriched[date] = entries[date].map((item) => {
        const live = byFile.get(item.file);
        if (!live) return { file: item.file, title: item.title, servings: null, photos: [], missing: true };
        return {
          file: item.file,
          title: live.title,
          servings: live.servings ?? null,
          photos: live.photos || [],
          missing: false,
        };
      });
    }
    const today = todayInZone(timeZone, now());
    const weekStart = mondayOfWeek(today);
    return {
      entries: enriched,
      today,
      week: Array.from({ length: 7 }, (_, i) => shiftDays(weekStart, i)),
    };
  }

  return {
    addRecipe, removeRecipe, applyUpdates, copyWeek, rawEntries, snapshot, error,
    pendingClears: () => [...cleared], acknowledge,
  };
}

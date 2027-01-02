import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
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

function sanitizeStored(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [date, arr] of Object.entries(raw)) {
    if (!isIsoDate(date) || !Array.isArray(arr)) continue;
    const clean = [];
    const seen = new Set();
    for (const item of arr) {
      if (!item || typeof item.file !== 'string' || typeof item.title !== 'string' || seen.has(item.file)) continue;
      seen.add(item.file);
      clean.push({ file: item.file, title: item.title });
      if (clean.length === MAX_RECIPES_PER_DAY) break;
    }
    if (clean.length) out[date] = clean;
  }
  return out;
}

export function createMealplan({ file, timeZone = 'Australia/Sydney', now = () => new Date() }) {
  let entries = {};
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    entries = sanitizeStored(parsed?.entries);
  } catch {
    entries = {};
  }

  function persist(next) {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    writeFileSync(tmp, JSON.stringify({ version: 1, entries: next }, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
    entries = next;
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
    persist(next);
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

  function applyUpdates(updates, recipes) {
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) {
      throw new InputError('Send an object of dates to recipe lists.');
    }
    const dates = Object.keys(updates);
    if (!dates.length || dates.length > 40) throw new InputError('Update between 1 and 40 days at a time.');
    const byFile = new Map(recipes.map((r) => [r.file, r]));
    const next = cloneEntries(entries);
    for (const date of dates) {
      if (!isIsoDate(date)) throw new InputError('Use calendar dates in YYYY-MM-DD format.');
      const list = updates[date];
      if (!Array.isArray(list) || list.length > MAX_RECIPES_PER_DAY) {
        throw new InputError('Each day needs a list of up to ' + MAX_RECIPES_PER_DAY + ' recipes.');
      }
      const clean = [];
      const seen = new Set();
      for (const f of list) {
        if (typeof f !== 'string' || !byFile.has(f)) throw new InputError('Recipe is not in the cookbook.');
        if (seen.has(f)) continue;
        seen.add(f);
        clean.push({ file: f, title: byFile.get(f).title });
      }
      if (clean.length) next[date] = clean;
      else delete next[date];
    }

    pruneAndPersist(next);
    return rawEntries();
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

  return { addRecipe, applyUpdates, rawEntries, snapshot };
}

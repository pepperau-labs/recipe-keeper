import { dailyRecipe, publishSensors } from './home-assistant.js';
import { syncConfig, syncController } from './sync.js';
import { readPhoto } from './photos.js';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openFolder, Conflict } from './files.js';
import { pathToFileURL } from 'node:url';
import { InputError, extractLocal, localModel, readPage, readWebPhoto } from './imports.js';
import { ExtractionError, buildOpenAIPayload, openaiProvider, requestOpenAI, validateSource } from './extract.js';
import { createConsentStore } from './consent.js';
import { createMealplan } from './mealplan.js';
import { calendarWorker, createCalendarSync } from './calendar.js';

const assets = new Map();
for (const file of [
  'index.html',
  'style.css',
  'app.js',
  'amounts.js',
  'pdf.mjs',
  'pdf.worker.mjs',
]) {
  const folder = file.endsWith('.mjs') ? 'node_modules/pdfjs-dist/build' : 'public';
  const type = file.endsWith('.html')
    ? 'text/html'
    : file.endsWith('.css')
      ? 'text/css'
      : 'text/javascript';
  assets.set(file === 'index.html' ? '/' : '/' + file, {
    type,
    file: new URL('../' + folder + '/' + file, import.meta.url),
  });
}

async function bodyOf(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw new InputError('Send JSON.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 18 * 1024 * 1024) throw new InputError('Request too large. Try fewer pages.');
    chunks.push(chunk);
  }
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString());
    if (input && typeof input === 'object') return input;
  } catch {}
  throw new InputError('Invalid input.');
}

export function cookbook({
  directory,
  ingress = false,
  provider = null,
  cloud = null,
  cloudError = null,
  cloudRequest = fetch,
  git = null,
  mqtt = false,
  interval,
  timeZone = 'Australia/Sydney',
  mealplanDir = null,
  calendar = null,
  calendarInterval,
  warnings = [],
}) {
  const folder = openFolder(directory);
  const consent = createConsentStore();
  // Supervisor supplies the user ID. The browser creates a fresh draft ID for each import.
  // Neither identifier is included in the provider request.
  const approvalHash = (req, input, source) => createHash('sha256')
    .update(JSON.stringify([req.headers['x-remote-user-id'], input.draftId, cloud.endpoint, cloud.model, source]))
    .digest('hex');
  new Intl.DateTimeFormat('en', { timeZone });
  let sensors;
  const calSync = calendar && (typeof calendar.sync === 'function' ? calendar : createCalendarSync(calendar));
  const plan = createMealplan({
    file: join(mealplanDir || (ingress ? '/data' : '.recipe-keeper'), 'mealplan.json'),
    timeZone,
    entityId: calSync?.entityId,
  });
  const calendarSync = calendarWorker(calSync, plan, () => folder.list().recipes, calendarInterval);
  function mealplanPayload(recipes = folder.list().recipes) {
    return { ...plan.snapshot(recipes), calendar: calendarSync.status() };
  }
  const sync = syncController(git, interval, () => {
    sensors?.update();
    const state = sync.status();
    if (state.status === 'synced' && state.pulled) calendarSync.schedule();
  });
  function summary(recipes = folder.list().recipes) {
    const daily = dailyRecipe(recipes, timeZone);
    return {
      daily: daily ? { title: daily.title, file: daily.file } : null,
      count: recipes.length,
      sync: sync.status(),
      mealplan: plan.error ? null : {
        entries: Object.fromEntries(Object.entries(plan.snapshot(recipes).entries).map(
          ([date, items]) => [date, items.map(({ file, title }) => ({ file, title }))],
        )),
      },
    };
  }
  function modified() {
    sync.schedule();
    sensors?.update();
    calendarSync.schedule();
  }
  if (mqtt) sensors = publishSensors(summary, undefined, undefined, { timeZone });
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
    );
    function json(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (ingress && req.socket.remoteAddress !== '172.30.32.2')
      return json(403, { error: 'Use Home Assistant Ingress.' });
    if (!ingress && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host))
      return json(403, { error: 'Use localhost.' });
    const path = req.url.split('?')[0];
    try {
      if (path === '/api/mealplan' && plan.error) return json(503, { error: plan.error });
      if (req.method === 'GET') {
        const asset = assets.get(path);
        if (asset) {
          res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
          return res.end(readFileSync(asset.file));
        }
        if (path.startsWith('/api/photos/')) {
          let filename;
          try {
            filename = decodeURIComponent(path.slice('/api/photos/'.length));
          } catch {
            throw new InputError('Invalid photo name.');
          }
          const photo = readPhoto(directory, filename);
          if (!photo) return json(404, { error: 'Photo missing.' });
          res.writeHead(200, { 'Content-Type': photo.type });
          return res.end(photo.bytes);
        }
        if (path === '/api/library') {
          const result = folder.list();
          return json(200, {
            warnings: [...warnings, ...(plan.error ? [plan.error] : [])],
            model: provider?.model ?? null,
            cloud: cloud ? { provider: 'OpenAI-compatible', model: cloud.model } : null,
            ...result,
            ...summary(result.recipes),
          });
        }
        if (path === '/api/sync') return json(200, sync.status());
        if (path === '/api/mealplan/calendar') return json(200, calendarSync.status());
        if (path === '/api/mealplan') return json(200, mealplanPayload());
      }
      if (req.method === 'POST') {
        const input = await bodyOf(req);
        if (path === '/api/page') return json(200, await readPage(input.url));
        if (path === '/api/web-photo') return json(200, await readWebPhoto(input.url));
        if (path === '/api/local') return json(200, await extractLocal(provider, input));
        if (path === '/api/extract/cloud/preview') {
          if (!cloud)
            throw new ExtractionError(
              cloudError ||
                'Set the OpenAI-compatible base URL, model and API key in app settings before using cloud extraction.',
            );
          if (ingress && (!req.headers['x-remote-user-id'] || typeof input.draftId !== 'string' ||
              !/^[0-9a-f]{32}$/.test(input.draftId)))
            throw new ExtractionError('Reopen Recipe Keeper from Home Assistant and preview this draft again.');
          const source = validateSource(input);
          const { token, expiresIn } = consent.prepare(approvalHash(req, input, source));
          return json(200, {
            token,
            expiresIn,
            provider: 'OpenAI-compatible',
            model: cloud.model,
            endpoint: cloud.endpoint,
            reason: 'Extract title, servings, ingredients and instructions from the source shown below.',
            payload: buildOpenAIPayload(cloud, source),
          });
        }
        if (path === '/api/extract/cloud/cancel') {
          consent.cancel(input?.token);
          return json(200, { cancelled: true });
        }
        if (path === '/api/extract/cloud/send') {
          if (!cloud)
            throw new ExtractionError(
              cloudError || 'OpenAI-compatible extraction is not configured.',
            );
          const candidate = {
            text: typeof input?.text === 'string' ? input.text : '',
            images: Array.isArray(input?.images) ? input.images : [],
          };
          if (!consent.consume(String(input?.token || ''), approvalHash(req, input, candidate)))
            throw new ExtractionError(
              'This Send once approval expired or was already used, or the source changed. Preview again to approve a new send.',
              409,
            );
          const source = validateSource(candidate);
          return json(200, await requestOpenAI(cloud, buildOpenAIPayload(cloud, source), cloudRequest));
        }
        if (path === '/api/sync') return json(200, await sync.run());
        if (path === '/api/recipes') {
          const recipe = folder.save(input);
          modified();
          return json(200, recipe);
        }
        if (path === '/api/remove') {
          folder.remove(input);
          modified();
          return json(200, { removed: true });
        }
        if (path === '/api/mealplan') {
          const recipes = folder.list().recipes;
          const result = {};
          if (input.add) {
            result.added = plan.addRecipe(input.add.date, input.add.file, recipes);
          } else if (input.remove) {
            result.removed = plan.removeRecipe(input.remove.date, input.remove.file);
          } else if (input.copyWeek) {
            plan.copyWeek(input.copyWeek, recipes);
          } else {
            const updates = input.updates ?? (input.date !== undefined ? { [input.date]: input.filenames } : null);
            plan.applyUpdates(updates, recipes, input.expected);
          }
          if (result.added !== false && result.removed !== false) {
            sensors?.update();
            calendarSync.schedule();
          }
          return json(200, { ...mealplanPayload(recipes), ...result });
        }
      }
      json(404, { error: 'Unknown route.' });
    } catch (error) {
      if (error instanceof Conflict) return json(409, { error: error.message });
      if (error instanceof InputError) return json(400, { error: error.message });
      if (error instanceof ExtractionError) return json(error.status || 400, { error: error.message });
      if (path === '/api/mealplan')
        return json(500, { error: 'Could not access the planner. Check app storage and try again.' });
      json(500, {
        error:
          path === '/api/recipes'
            ? 'Save failed. Keep this draft and retry.'
            : 'Unable to read this source. Check your connection or enter the recipe manually.',
      });
    }
  });
  server.once('listening', () => {
    sync.run();
    calendarSync.schedule();
  });
  server.once('close', () => {
    sync.stop();
    calendarSync.stop();
    sensors?.stop();
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ingress = process.env.HA_INGRESS === '1';
  const dir = ingress ? '/config/recipes' : process.env.RECIPE_DIR || 'recipes';
  const settings = ingress
    ? JSON.parse(readFileSync('/data/options.json', 'utf8'))
    : {
        ollama_local_only: process.env.OLLAMA_LOCAL_ONLY === 'true',
        ollama_url: process.env.OLLAMA_URL,
        ollama_model: process.env.OLLAMA_MODEL,
        openai_base_url: process.env.OPENAI_BASE_URL,
        openai_api_key: process.env.OPENAI_API_KEY,
        openai_model: process.env.OPENAI_MODEL,
        git_url: process.env.FORGEJO_URL,
        git_username: process.env.FORGEJO_USERNAME,
        git_token: process.env.FORGEJO_TOKEN,
        time_zone: process.env.TZ,
        calendar_entity: process.env.CALENDAR_ENTITY,
      };
  let git;
  try {
    git = syncConfig(settings, dir, ingress ? '/data' : '.recipe-keeper', ingress);
  } catch {
    git = { error: 'Check the Git clone URL, username and token in app settings.' };
  }
  let cloud = null,
    cloudError = null;
  try {
    cloud = openaiProvider(settings);
  } catch (error) {
    cloudError = error.message;
  }
  const warnings = [];
  if (cloudError) warnings.push(cloudError);
  let provider = null;
  try {
    provider = localModel(settings);
  } catch {
    warnings.push('Local AI is off. Check the Ollama address and model in settings.');
  }
  let timeZone = settings.time_zone || 'Australia/Sydney';
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    timeZone = 'UTC';
    warnings.push('Invalid time zone. Using UTC until you correct it in settings and restart.');
  }
  const entityId = settings.calendar_entity?.trim();
  let calendar = null;
  if (entityId) {
    if (/^calendar\.[a-z0-9_]+$/.test(entityId) && process.env.SUPERVISOR_TOKEN)
      calendar = { entityId, token: process.env.SUPERVISOR_TOKEN };
    else warnings.push('Calendar sync is off. Check the calendar entity and Supervisor access.');
  }
  const server = cookbook({
    ingress,
    directory: dir,
    provider,
    warnings,
    cloud,
    cloudError,
    git,
    timeZone,
    mqtt: ingress && settings.mqtt_enabled,
    interval: (settings.sync_minutes || 5) * 60000,
    mealplanDir: ingress ? '/data' : process.env.RK_DATA_DIR || '.recipe-keeper',
    calendar,
  });
  process.once('SIGTERM', () => server.close());
  server.listen(8099, ingress ? '0.0.0.0' : '127.0.0.1', () =>
    console.log(
      ingress ? 'Recipe Keeper ready for Ingress' : 'Recipe Keeper at http://127.0.0.1:8099/',
    ),
  );
}

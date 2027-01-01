import { dailyRecipe, publishSensors } from './home-assistant.js';
import { syncConfig, syncController } from './sync.js';
import { readPhoto } from './photos.js';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { openFolder, Conflict } from './files.js';
import { pathToFileURL } from 'node:url';
import { InputError, extractLocal, localModel, readPage, readWebPhoto } from './imports.js';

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
  git = null,
  mqtt = false,
  interval,
  timeZone = 'Australia/Sydney',
}) {
  const folder = openFolder(directory);
  new Intl.DateTimeFormat('en', { timeZone });
  let sensors;
  const sync = syncController(git, interval, () => sensors?.update());
  function summary(recipes = folder.list().recipes) {
    const daily = dailyRecipe(recipes, timeZone);
    return {
      daily: daily ? { title: daily.title, file: daily.file } : null,
      count: recipes.length,
      sync: sync.status(),
    };
  }
  function modified() {
    sync.schedule();
    sensors?.update();
  }
  if (mqtt) sensors = publishSensors(summary);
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
            model: provider?.model ?? null,
            ...result,
            ...summary(result.recipes),
          });
        }
        if (path === '/api/sync') return json(200, sync.status());
      }
      if (req.method === 'POST') {
        const input = await bodyOf(req);
        if (path === '/api/page') return json(200, await readPage(input.url));
        if (path === '/api/web-photo') return json(200, await readWebPhoto(input.url));
        if (path === '/api/local') return json(200, await extractLocal(provider, input));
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
      }
      json(404, { error: 'Unknown route.' });
    } catch (error) {
      if (error instanceof Conflict) return json(409, { error: error.message });
      if (error instanceof InputError) return json(400, { error: error.message });
      json(500, {
        error:
          path === '/api/recipes'
            ? 'Save failed. Keep this draft and retry.'
            : 'Unable to read this source. Check your connection or enter the recipe manually.',
      });
    }
  });
  server.once('listening', () => sync.run());
  server.once('close', () => {
    sync.stop();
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
        git_url: process.env.FORGEJO_URL,
        git_username: process.env.FORGEJO_USERNAME,
        git_token: process.env.FORGEJO_TOKEN,
        time_zone: process.env.TZ,
      };
  let git;
  try {
    git = syncConfig(settings, dir, ingress ? '/data' : '.recipe-keeper', ingress);
  } catch {
    git = { error: 'Check the Git clone URL, username and token in app settings.' };
  }
  const server = cookbook({
    ingress,
    directory: dir,
    provider: localModel(settings),
    git,
    timeZone: settings.time_zone || 'Australia/Sydney',
    mqtt: ingress && settings.mqtt_enabled,
    interval: (settings.sync_minutes || 5) * 60000,
  });
  process.once('SIGTERM', () => server.close());
  server.listen(8099, ingress ? '0.0.0.0' : '127.0.0.1', () =>
    console.log(
      ingress ? 'Recipe Keeper ready for Ingress' : 'Recipe Keeper at http://127.0.0.1:8099/',
    ),
  );
}

import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIPv4 } from 'node:net';
import { Parser } from 'htmlparser2';
import ipaddr from 'ipaddr.js';
import { EXTRACTION_SCHEMA, ExtractionError, SYSTEM_PROMPT, normalizeExtraction, validateSource } from './extract.js';

export class InputError extends Error {}

export function pageURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new InputError('Enter a complete HTTPS link.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.hostname.startsWith('[') ||
    isIPv4(url.hostname) ||
    !url.hostname.includes('.')
  ) {
    throw new InputError('Use a public HTTPS website with a domain name.');
  }
  return url;
}

export async function publicAddress(hostname, resolve = lookup) {
  const addresses = await resolve(hostname, { family: 4, all: true });
  if (
    !addresses.length ||
    addresses.some(({ address }) => ipaddr.parse(address).range() !== 'unicast')
  ) {
    throw new InputError('This website is not on the public internet.');
  }
  return addresses[0].address;
}

async function download(value, image, redirects = 3, signal = AbortSignal.timeout(12000)) {
  const url = pageURL(value);
  const address = await publicAddress(url.hostname);
  // Pin the checked address. Keep the original hostname for TLS and the Host header.
  const response = await new Promise((resolve, reject) => {
    get(
      url,
      {
        agent: false,
        family: 4,
        signal,
        lookup: (_, options, done) => done(null, address, 4),
        headers: {
          Accept: image ? 'image/jpeg,image/png,image/webp' : 'text/html',
          'User-Agent': 'RecipeKeeper/0.2',
        },
      },
      resolve,
    ).on('error', reject);
  });
  const { statusCode, headers } = response;
  if (statusCode >= 300 && statusCode < 400 && redirects && headers.location) {
    response.destroy();
    return download(new URL(headers.location, url), image, redirects - 1, signal);
  }
  const type = headers['content-type']?.split(';')[0].trim().toLowerCase();
  const accepted = image ? ['image/jpeg', 'image/png', 'image/webp'] : ['text/html'];
  if (statusCode !== 200 || !accepted.includes(type)) {
    response.destroy();
    if (image) throw new InputError('Website photo unavailable. Choose a local photo instead.');
    throw new InputError(
      'The site did not return a recipe page. Copy the recipe into a blank draft.',
    );
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response) {
    size += chunk.length;
    if (image && size > 10 * 1024 * 1024) throw new InputError('Image exceeds 10 MiB.');
    if (!image && size > 2 * 1024 * 1024)
      throw new InputError('Page exceeds the 2 MiB limit. Try manual entry.');
    chunks.push(chunk);
  }
  return { bytes: Buffer.concat(chunks), url, type };
}

export async function readPage(value) {
  const { bytes, url } = await download(value, false);
  return parsePage(bytes.toString('utf8'), url);
}

export async function readWebPhoto(value) {
  const { bytes, type } = await download(value, true);
  return { type, data: bytes.toString('base64') };
}

function recipeInfo(recipe, base) {
  const info = {};
  const yields = [recipe?.recipeYield].flat();
  for (const value of yields) {
    const match = String(value)
      .trim()
      .match(/^(?:serves?\s+)?(\d{1,4})(?:\s+(?:servings?|people|portions?))?$/i);
    if (match && +match[1] > 0 && +match[1] <= 1000) {
      info.servings = Number(match[1]);
      break;
    }
  }
  for (const entry of [recipe?.image].flat()) {
    const src = typeof entry === 'string' ? entry : (entry?.url ?? entry?.contentUrl);
    if (!src) continue;
    try {
      info.webPhoto = pageURL(new URL(src, base)).href;
      break;
    } catch {
      /* Skip unusable URLs. */
    }
  }
  return info;
}

function lines(value) {
  if (Array.isArray(value)) return value.flatMap(lines);
  if (typeof value === 'string')
    return value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  return value && typeof value === 'object'
    ? lines(value.itemListElement ?? value.text ?? value.name)
    : [];
}

export function parsePage(html, base) {
  let block = null;
  let hidden = 0;
  const invisible = ['script', 'style', 'noscript', 'svg', 'nav', 'footer'];
  const text = [];
  let recipe;
  new Parser({
    onopentag(tag, attrs) {
      if (invisible.includes(tag)) hidden++;
      if (tag === 'script' && attrs.type === 'application/ld+json') block = '';
    },
    ontext(data) {
      if (block !== null) block += data;
      else if (!hidden && data.trim()) text.push(data.trim());
    },
    onclosetag(tag) {
      if (invisible.includes(tag)) hidden--;
      if (tag !== 'script' || block === null) return;
      try {
        const nodes = [JSON.parse(block)].flat().flatMap((node) => node?.['@graph'] ?? node);
        recipe ??= nodes.find((node) => [node?.['@type']].flat().includes('Recipe'));
      } catch {
        /* Other JSON-LD blocks may still contain the recipe. */
      }
      block = null;
    },
  }).end(html);
  return {
    ...recipeInfo(recipe, base),
    title: typeof recipe?.name === 'string' ? recipe.name : '',
    ingredients: lines(recipe?.recipeIngredient),
    steps: lines(recipe?.recipeInstructions),
    text: text.join('\n').slice(0, 24000),
  };
}

export function localModel(settings) {
  if (!settings.ollama_local_only || !settings.ollama_url || !settings.ollama_model) return null;
  const url = new URL(settings.ollama_url);
  if (
    url.protocol !== 'http:' ||
    !isIPv4(url.hostname) ||
    !['loopback', 'private'].includes(ipaddr.parse(url.hostname).range()) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash ||
    /cloud/i.test(settings.ollama_model)
  ) {
    throw new Error('Configure Ollama with a private IPv4 HTTP origin and a local model.');
  }
  return { endpoint: new URL('/api/chat', url), model: settings.ollama_model };
}

export async function extractLocal(provider, input, request = fetch) {
  if (!provider) throw new InputError('Local AI is disabled. Enter the recipe by hand.');
  const source = validateSource(input);
  let response;
  try {
    response = await request(provider.endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: provider.model,
        stream: false,
        options: { temperature: 0 },
        format: EXTRACTION_SCHEMA,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: source.text || 'Read the attached recipe.', images: source.images },
        ],
      }),
    });
  } catch {
    throw new ExtractionError('Local model could not be reached. Your draft is unchanged.', 502);
  }
  if (!response.ok)
    throw new ExtractionError('Local inference failed. Your draft is unchanged.', 502);
  let parsed;
  try {
    parsed = JSON.parse((await response.json()).message.content);
  } catch {
    throw new ExtractionError('Local model did not return valid recipe JSON.', 502);
  }
  return normalizeExtraction(parsed);
}

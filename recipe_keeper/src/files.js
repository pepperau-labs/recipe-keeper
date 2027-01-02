import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  linkSync,
} from 'node:fs';
import { join, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { InputError, pageURL } from './imports.js';

import { preparePhotos, writePhotos } from './photos.js';

export class Conflict extends InputError {}
const hash = (value) => createHash('sha256').update(value).digest('hex');
const limit = 512 * 1024;

function fields({ title, ingredients, steps, notes = '', url = '', servings = null, photos = [] }) {
  if (servings !== null && (!Number.isInteger(servings) || servings < 1 || servings > 1000)) {
    throw new InputError('Servings must be a whole number from 1 to 1,000 or blank.');
  }
  const line = (value) => typeof value === 'string' && value.trim() && !/[\r\n]/.test(value);
  if (
    !line(title) ||
    title.length > 200 ||
    typeof notes !== 'string' ||
    ![ingredients, steps].every(
      (group) =>
        Array.isArray(group) &&
        group.length &&
        group.length <= 300 &&
        group.every((s) => line(s) && s.length <= 4000),
    )
  ) {
    throw new InputError(
      'Add a title, ingredients and instructions. Use one line per ingredient or step.',
    );
  }
  return {
    title: title.trim(),
    servings,
    photos: [...preparePhotos(photos).keys()],
    ingredients: ingredients.map((s) => s.trim()),
    steps: steps.map((s) => s.trim()),
    notes: notes.trim(),
    url: url ? pageURL(url).href : '',
  };
}

function markdown(input) {
  const { title, ingredients, steps, notes, url, servings, photos } = fields(input);
  const lines = ['# ' + title, ''];
  if (url) lines.push('Source: ' + url, '');
  if (servings) lines.push('Servings: ' + servings, '');
  for (const photo of photos) lines.push('![Recipe photo](' + photo + ')', '');
  lines.push(
    '## Ingredients',
    '',
    ...ingredients.map((s) => '- ' + s),
    '',
    '## Instructions',
    '',
    ...steps.map((s, i) => i + 1 + '. ' + s),
    '',
  );
  if (notes) lines.push('## Notes', '', notes, '');
  const text = lines.join('\n');
  if (Buffer.byteLength(text) > limit) throw new InputError('Recipe exceeds 512 KiB.');
  return text;
}

export function parseRecipe(text, file) {
  const match = text
    .replaceAll('\r\n', '\n')
    .trim()
    .match(
      /^# ([^\n]+)\n+([\s\S]*?)## Ingredients\n+([\s\S]+?)\n+## Instructions\n+([\s\S]+?)(?:\n+## Notes\n+([\s\S]*))?$/i,
    );
  if (!match) throw new InputError('Unexpected Markdown format.');
  const [, title, header, items, method, notes] = match;
  let url, servings;
  const photos = [];
  for (const row of header.split('\n').filter(Boolean)) {
    const image = row.match(/^!\[Recipe photo\]\(([^)]+)\)$/);
    if (image) photos.push(image[1]);
    else if (url === undefined && /^Source: .+$/i.test(row)) url = row.slice(8);
    else if (servings === undefined && /^Servings: \d+$/i.test(row))
      servings = Number(row.slice(10));
    else throw new InputError('Unknown recipe metadata.');
  }
  function list(block, pattern) {
    return block
      .split('\n')
      .filter((s) => s.trim())
      .map((s) => {
        if (!pattern.test(s)) throw new InputError('Unexpected list item.');
        return s.replace(pattern, '');
      });
  }
  const data = fields({
    title,
    servings,
    photos,
    url,
    notes,
    ingredients: list(items, /^[-*] /),
    steps: list(method, /^\d+\. /),
  });
  return { ...data, file, revision: hash(text) };
}

export function openFolder(directory) {
  mkdirSync(directory, { recursive: true });
  function read(file) {
    if (
      typeof file !== 'string' ||
      basename(file) !== file ||
      !file.endsWith('.md') ||
      file.startsWith('.') ||
      /[\\\0]/.test(file)
    )
      throw new InputError('Invalid recipe filename.');
    const fd = openSync(
      join(directory, file),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > limit) throw new InputError('Unsupported recipe file.');
      const bytes = readFileSync(fd);
      return parseRecipe(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), file);
    } finally {
      closeSync(fd);
    }
  }
  function check(input) {
    try {
      if (read(input.file).revision === input.revision) return;
    } catch {
      /* Missing, moved or invalid files must also be protected. */
    }
    throw new Conflict('File changed on disk. Copy your edits and reload before continuing.');
  }
  return {
    list() {
      const recipes = [],
        skipped = [];
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.md') || entry.name.startsWith('.')) continue;
        try {
          recipes.push(read(entry.name));
        } catch {
          skipped.push(entry.name);
        }
      }
      recipes.sort((a, b) => a.title.localeCompare(b.title));
      return { recipes, skipped };
    },
    save(input) {
      const photos = preparePhotos(input.photos);
      const text = markdown({ ...input, photos: [...photos.keys()] });
      const slug =
        input.title
          .normalize('NFKC')
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()
          .slice(0, 48)
          .trim() || 'Recipe';
      if (!input.file && (typeof input.id !== 'string' || !/^[0-9a-f]{32}$/.test(input.id)))
        throw new InputError('Invalid draft ID.');
      const file = input.file || slug + ' - ' + input.id.slice(0, 8) + '.md';
      const result = parseRecipe(text, file);
      if (input.file && typeof input.file !== 'string')
        throw new InputError('Invalid recipe filename.');
      const target = join(directory, file);
      const temp = join(directory, '.' + randomUUID() + '.tmp');
      try {
        writeFileSync(temp, text, { flag: 'wx', flush: true });
        if (input.file) check(input);
        writePhotos(directory, photos);
        if (input.file) renameSync(temp, target);
        else linkSync(temp, target); // Publish a complete new file without overwriting another recipe.
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        if (read(file).revision !== result.revision)
          throw new Conflict('File already exists. Reload the cookbook.');
      } finally {
        try {
          unlinkSync(temp);
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      }
      return result;
    },
    remove(input) {
      check(input);
      unlinkSync(join(directory, input.file));
    },
  };
}

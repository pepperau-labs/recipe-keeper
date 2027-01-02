import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  existsSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { openFolder } from '../src/files.js';
import { syncConfig, syncController, syncOnce } from '../src/sync.js';

test('config labels use plain Git username and access token wording', () => {
  const labels = readFileSync(new URL('../translations/en.yaml', import.meta.url), 'utf8');
  assert.match(labels, /git_username:\s*\n\s*name: Git username/);
  assert.match(labels, /git_token:\s*\n\s*name: Git access token/);
  assert.ok(!labels.includes('Forgejo'), 'configuration labels should not mention Forgejo');
  assert.throws(
    () =>
      syncConfig(
        { git_url: 'https://git.int.pprbry.net/pepperau-labs/recipes.git', git_username: 'u' },
        '/tmp/cookbook',
        '/tmp/data',
        true,
      ),
    { message: 'Set the Git username and access token.' },
  );
});

const sample = readFileSync(new URL('../../examples/Lemon slice.md', import.meta.url), 'utf8');
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'recipe-sync-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, 'cookbook');
  const config = { directory, state: join(root, 'private'), remote: join(root, 'remote.git') };
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  git('init', '--bare', '-b', 'main', config.remote);
  git('init', '-b', 'main', 'editor');
  const other = (...args) => git('-C', 'editor', ...args);
  other('remote', 'add', 'origin', config.remote);
  const files = join(root, 'editor', 'recipes');
  openFolder(files);
  writeFileSync(join(root, 'editor', 'README.md'), 'Keep me');
  writeFileSync(join(files, 'Lemon slice.md'), sample);
  function publish() {
    other('add', '-A');
    other('commit', '-m', 'Update from Forgejo');
    other('push', 'origin', 'main');
  }
  publish();
  return {
    config,
    book: openFolder(directory),
    published: files,
    other,
    publish,
    run: () => syncOnce(config),
  };
}

test('first sync, concurrent independent edits, images and deletion round-trip through main', async (t) => {
  const { config, book, published, other, publish, run } = setup(t);
  assert.equal((await run()).pulled, 1);
  const note = book.list().recipes[0];
  book.save({ ...note, servings: 8 });
  const photo = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvKJAAAAABJRU5ErkJggg==',
    'base64',
  );
  writeFileSync(join(config.directory, 'photo.png'), photo);
  writeFileSync(join(config.directory, '.env'), 'ignored');
  writeFileSync(join(published, 'Pie.md'), sample.replace('Lemon slice', 'Pie'));
  publish();
  assert.deepEqual(await run(), { status: 'synced', pushed: 2, pulled: 1 });
  assert.equal(book.list().recipes.length, 2);
  other('pull', '--ff-only', 'origin', 'main');
  assert.match(readFileSync(join(published, note.file), 'utf8'), /Servings: 8/);
  assert.deepEqual(readFileSync(join(published, 'photo.png')), photo);
  assert.equal(existsSync(join(published, '.env')), false);
  assert.equal(other('show', 'HEAD:README.md'), 'Keep me');
  book.remove(book.list().recipes[0]);
  unlinkSync(join(published, 'photo.png'));
  publish();
  assert.deepEqual(await run(), { status: 'synced', pushed: 1, pulled: 1 });
  assert.equal(existsSync(join(config.directory, 'photo.png')), false);
  assert.deepEqual(await run(), { status: 'synced', pushed: 0, pulled: 0 });
});
test('diverging edits and delete/edit conflicts leave both versions intact', async (t) => {
  const { config, book, published, publish, run } = setup(t);
  await run();
  const note = book.list().recipes[0];
  book.save({ ...note, title: 'My edit' });
  writeFileSync(join(published, note.file), sample.replace('Lemon slice', 'Other edit'));
  publish();
  assert.deepEqual(await run(), { status: 'conflict', conflicts: [note.file] });
  assert.equal(book.list().recipes[0].title, 'My edit');
  book.remove(book.list().recipes[0]);
  assert.equal((await run()).status, 'conflict');
  writeFileSync(join(config.directory, note.file), readFileSync(join(published, note.file)));
  assert.equal((await run()).status, 'synced');
});
test('offline retry, invalid content and symlinks cannot destroy the local library', async (t) => {
  const { config, book, published, publish, run } = setup(t);
  const controller = syncController(config);
  t.after(() => controller.stop());
  await run();
  renameSync(config.remote, config.remote + '-old');
  const note = book.list().recipes[0];
  book.save({ ...note, title: 'Offline edit' });
  assert.equal((await controller.run()).status, 'error');
  renameSync(config.remote + '-old', config.remote);
  assert.equal((await controller.run()).pushed, 1);
  assert.equal(book.list().recipes[0].title, 'Offline edit');
  symlinkSync('/tmp', join(config.directory, 'file.md'));
  await assert.rejects(run(), /Cannot read/);
  unlinkSync(join(config.directory, 'file.md'));
  writeFileSync(join(config.directory, 'invalid.md'), '# Personal note');
  await assert.rejects(run(), /format/);
  assert.equal(existsSync(join(published, 'invalid.md')), false);
});
test('remote symlinks are rejected before publishing local files', async (t) => {
  const { book, published, publish, run } = setup(t);
  symlinkSync('../README.md', join(published, 'Escape.md'));
  publish();
  await assert.rejects(run(), /Unsupported Git entry/);
  assert.equal(book.list().recipes.length, 0);
});
test('sync is opt-in, uses HTTPS and does not put credentials in remote URLs', () => {
  assert.equal(syncConfig({}, '/recipes', '/data', true), null);
  const settings = {
    git_username: 'reader',
    git_token: 'test',
    git_url: 'https://example.org/me/recipes.git',
  };
  assert.equal(syncConfig(settings, '/recipes', '/data', true).remote, settings.git_url);
  for (const url of [
    'file:///tmp/repo',
    'http://example.org/me/repo.git',
    'https://user:pass@example.org/me/repo.git',
  ]) {
    assert.throws(() => syncConfig({ ...settings, git_url: url }, '/recipes', '/data', true));
  }
});

test('an empty mount cannot erase a populated remote on restart', async (t) => {
  const { config, published, publish, run } = setup(t);
  writeFileSync(join(published, 'Pie.md'), sample.replace('Lemon slice', 'Pie'));
  publish();
  await run();
  renameSync(config.directory, config.directory + '-backup');
  openFolder(config.directory);
  await assert.rejects(run(), /empty/);
});

test('a missing mount cannot propagate a deletion even for a one-recipe cookbook', async (t) => {
  const { config, run, other } = setup(t);
  await run();
  renameSync(config.directory, config.directory + '-backup');
  openFolder(config.directory);
  await assert.rejects(run(), /empty/);
  writeFileSync(join(config.directory, 'New recipe.md'), sample);
  await assert.rejects(run(), /empty or missing/);
  other('fetch', 'origin', 'main');
  assert.equal(other('show', 'FETCH_HEAD:recipes/Lemon slice.md'), sample);
});

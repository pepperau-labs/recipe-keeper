import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseRecipe } from './files.js';
import { photoName } from './photos.js';

const baseRef = 'refs/recipe-keeper/last-sync';
const managed = (name) =>
  !name.startsWith('.') &&
  !/[\\/\u0000-\u001f]/.test(name) &&
  (name.endsWith('.md') || photoName.test(name));
const limit = (name) => (name.endsWith('.md') ? 512 * 1024 : 10 * 1024 * 1024);
class SyncError extends Error {}

// Match the object IDs returned by Git's ls-tree without staging local files.
function blobId(bytes) {
  return createHash('sha1')
    .update('blob ' + bytes.length + '\0')
    .update(bytes)
    .digest('hex');
}

function validate(name, bytes) {
  if (name.endsWith('.md')) {
    try {
      parseRecipe(new TextDecoder('utf-8', { fatal: true }).decode(bytes), name);
    } catch {
      throw new SyncError('Check the Markdown format in ' + name);
    }
  } else {
    const valid = /\.png$/i.test(name)
      ? bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
      : /\.webp$/i.test(name)
        ? bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
        : bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
    if (!valid) throw new SyncError('Invalid photo: ' + name);
  }
}

function localFile(directory, name) {
  let fd;
  try {
    fd = openSync(
      join(directory, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit(name)) throw new SyncError('Unsupported file: ' + name);
    const bytes = readFileSync(fd);
    return { bytes, id: blobId(bytes) };
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    if (error instanceof SyncError) throw error;
    throw new SyncError('Cannot read file: ' + name);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function install(directory, name, previous, bytes) {
  const path = join(directory, name);
  const temp = join(directory, '.' + randomUUID() + '.tmp');
  try {
    if (bytes) writeFileSync(temp, bytes, { flag: 'wx', flush: true });
    if (localFile(directory, name).id !== previous)
      throw new SyncError('Local edit during sync. Retry: ' + name);
    if (!bytes) unlinkSync(path);
    else if (previous) renameSync(temp, path);
    else linkSync(temp, path);
  } finally {
    if (bytes)
      try {
        unlinkSync(temp);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
  }
}

function gitClient(state, auth) {
  return (args, input) =>
    new Promise((resolve, reject) => {
      const options = [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'http.followRedirects=false',
        '-c',
        'user.name=Recipe Keeper',
        '-c',
        'user.email=recipe-keeper@localhost',
      ];
      // Keep tokens out of URLs, arguments, Git config and logs.
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' };
      delete env.SUPERVISOR_TOKEN;
      delete env.FORGEJO_TOKEN;
      if (auth?.token) {
        options.push(
          '-c',
          'credential.helper=',
          '-c',
          'credential.helper=!f() { if test "$1" = get; then printf "username=%s\\npassword=%s\\n" "$RK_USER" "$RK_TOKEN"; fi; }; f',
        );
        env.RK_USER = auth.username;
        env.RK_TOKEN = auth.token;
      }
      const proc = execFile(
        'git',
        [...options, ...args],
        {
          cwd: state,
          env,
          encoding: 'buffer',
          timeout: 45000,
          maxBuffer: 12 * 1024 * 1024,
        },
        (error, out) => {
          if (error)
            return reject(
              new SyncError(
                'Git ' +
                  args[0] +
                  ' failed. Check connectivity, credentials and the main branch, then retry.',
              ),
            );
          resolve(out);
        },
      );
      proc.stdin.on('error', () => {});
      proc.stdin.end(input);
    });
}

async function inventory(git, ref) {
  const result = new Map();
  if (!ref) return result;
  const entries = await git(['ls-tree', '-r', '-l', '-z', ref, '--', 'recipes/']);
  for (const row of entries.toString().split('\0').filter(Boolean)) {
    const split = row.indexOf('\t');
    const name = row.slice(split + 1).slice('recipes/'.length);
    if (!managed(name)) continue;
    const [mode, type, id, size] = row.slice(0, split).trim().split(/\s+/);
    if (mode !== '100644' || type !== 'blob' || Number(size) > limit(name))
      throw new SyncError('Unsupported Git entry: ' + name);
    result.set(name, id);
  }
  return result;
}

// The private bare repository is never checked out into the user's cookbook.
// The previous commit is the common ancestor for a three-way, per-file merge.
export async function syncOnce({ directory, state, remote, auth }) {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const git = gitClient(state, auth);
  const text = async (args) => (await git(args)).toString().trim();
  await git(['init', '--bare', '-q', '--initial-branch=main', '--object-format=sha1']);
  const last = await text(['for-each-ref', '--format=%(objectname)', baseRef]);
  if ((await text(['rev-parse', '--is-bare-repository'])) !== 'true')
    throw new SyncError('Invalid sync directory.');
  await git(['fetch', '--no-tags', '--no-recurse-submodules', '--', remote, 'refs/heads/main']);
  const head = await text(['rev-parse', 'FETCH_HEAD']);
  if (last && (await text(['merge-base', last, head])) !== last)
    throw new SyncError('Git history changed. Check the recipes repository before syncing.');
  const before = await inventory(git, last);
  const incoming = await inventory(git, head);
  const local = new Map();
  for (const name of readdirSync(directory).filter(managed)) {
    const { bytes, id } = localFile(directory, name);
    if (!bytes) continue;
    if (id !== before.get(name)) validate(name, bytes);
    local.set(name, id);
  }
  const pull = [],
    push = [],
    conflicts = [];
  for (const name of new Set([...before.keys(), ...local.keys(), ...incoming.keys()])) {
    const original = before.get(name),
      here = local.get(name),
      there = incoming.get(name);
    if (here === there) continue;
    if (here === original) pull.push(name);
    else if (there === original) push.push(name);
    else conflicts.push(name);
  }
  if (conflicts.length) return { status: 'conflict', conflicts };
  // A missing configuration volume must not wipe out a populated repository.
  const deleting = push.some((name) => !local.has(name));
  if (deleting && ![...before.keys()].some((name) => local.has(name))) {
    throw new SyncError(
      'The previous cookbook is empty or missing. Check the mount and restore the synced files before retrying.',
    );
  }

  // Validate all incoming blobs before changing the live directory.
  for (const name of pull) {
    if (incoming.has(name)) validate(name, await git(['cat-file', 'blob', incoming.get(name)]));
  }
  let next = head;
  if (push.length) {
    await git(['read-tree', head]);
    const entries = [];
    for (const name of push) {
      let entry = '0 ' + '0'.repeat(40);
      if (local.has(name)) {
        const { bytes, id } = localFile(directory, name);
        if (id !== local.get(name)) throw new SyncError('Local edit during sync. Retry: ' + name);
        await git(['hash-object', '-w', '--stdin'], bytes);
        entry = '100644 ' + id;
      }
      entries.push(entry + '\trecipes/' + name + '\0');
    }
    await git(['update-index', '-z', '--index-info'], entries.join(''));
    const tree = await text(['write-tree']);
    next = await text(['commit-tree', tree, '-p', head, '-m', 'Sync cookbook from Recipe Keeper']);
    // Files can change while Git prepares the commit, including
    // a file recreated after the initial scan marked it for deletion.
    for (const name of push) {
      if (localFile(directory, name).id !== local.get(name))
        throw new SyncError('Local edit during sync. Retry: ' + name);
    }
    await git(['push', '--', remote, next + ':refs/heads/main']);
  }
  for (const name of pull) {
    const bytes = incoming.has(name) ? await git(['cat-file', 'blob', incoming.get(name)]) : null;
    install(directory, name, local.get(name), bytes);
  }
  await git(['update-ref', baseRef, next]);
  return { status: 'synced', pulled: pull.length, pushed: push.length };
}

export function syncConfig(settings, directory, dataDir, ingress) {
  if (!settings.git_url) return null;
  let url;
  try {
    url = new URL(settings.git_url);
  } catch {
    throw new SyncError('Use a clean HTTPS Git clone URL.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[\w.-]+\/[\w.-]+\.git$/.test(url.pathname)
  )
    throw new SyncError('Use a clean HTTPS Git clone URL.');
  if ((ingress || settings.git_token) && (!settings.git_username || !settings.git_token))
    throw new SyncError('Set the Git username and access token.');
  const key = createHash('sha256').update(url.href).update(resolve(directory)).digest('hex');
  return {
    directory,
    state: join(dataDir, 'sync', key),
    remote: url.href,
    auth: { username: settings.git_username, token: settings.git_token },
  };
}

export function syncController(config, interval = 300000, changed = () => {}) {
  let state = { status: config ? 'pending' : 'disabled' },
    active,
    timer,
    pending = false;
  async function run() {
    if (!config) return state;
    if (config.error) return (state = { status: 'error', message: config.error });
    if (active) return active;
    clearTimeout(timer);
    state = { status: 'syncing', lastSuccess: state.lastSuccess };
    changed();
    active = syncOnce(config)
      .then((result) => ({
        ...result,
        lastSuccess: result.status === 'synced' ? new Date().toISOString() : state.lastSuccess,
      }))
      .catch((error) => ({
        status: 'error',
        lastSuccess: state.lastSuccess,
        message:
          error instanceof SyncError
            ? error.message
            : 'Sync failed. Check the cookbook and Git storage.',
      }))
      .then((result) => {
        state = result;
        active = null;
        if (pending) {
          pending = false;
          schedule();
        }
        changed();
        return result;
      });
    return active;
  }
  function schedule() {
    if (!config || config.error) return;
    if (active) {
      pending = true;
      return;
    }
    state = { status: 'pending', lastSuccess: state.lastSuccess };
    changed();
    clearTimeout(timer);
    timer = setTimeout(run, 1500);
    timer.unref();
  }
  const repeat = config && !config.error ? setInterval(run, interval) : null;
  repeat?.unref();
  return {
    run,
    schedule,
    status: () => state,
    stop() {
      clearTimeout(timer);
      clearInterval(repeat);
    },
  };
}

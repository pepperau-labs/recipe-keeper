import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { InputError } from './imports.js';

const maxSize = 2 * 1024 * 1024;
export const photoName = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,144}\.(?:jpe?g|png|webp)$/iu;
const nameFor = (bytes) => 'photo-' + createHash('sha256').update(bytes).digest('hex') + '.jpg';

export function preparePhotos(values = []) {
  if (!Array.isArray(values) || values.length > 6)
    throw new InputError('Choose up to six recipe photos.');
  const photos = new Map();
  for (const value of values) {
    if (typeof value === 'string' && photoName.test(value)) {
      if (!photos.has(value)) photos.set(value, null);
      continue;
    }
    if (typeof value?.jpeg !== 'string') throw new InputError('Invalid recipe photo.');
    const bytes = Buffer.from(value.jpeg, 'base64');
    if (
      bytes.length < 10 ||
      bytes.length > maxSize ||
      bytes.toString('base64') !== value.jpeg ||
      !bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])) ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9
    ) {
      throw new InputError('Use a valid photo up to 2 MiB after resizing.');
    }
    photos.set(nameFor(bytes), bytes);
  }
  return photos;
}

export function readPhoto(directory, name) {
  if (!photoName.test(name)) return null;
  let fd;
  try {
    fd = openSync(
      join(directory, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 10 * 1024 * 1024) return null;
    const bytes = readFileSync(fd);
    if (/\.jpe?g$/i.test(name) && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
      return { bytes, type: 'image/jpeg' };
    if (/\.png$/i.test(name) && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
      return { bytes, type: 'image/png' };
    if (
      /\.webp$/i.test(name) &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP'
    )
      return { bytes, type: 'image/webp' };
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function writePhotos(directory, photos) {
  for (const [name, bytes] of photos) {
    if (!bytes) continue;
    try {
      writeFileSync(join(directory, name), bytes, { flag: 'wx', flush: true });
    } catch (err) {
      if (err.code !== 'EEXIST' || !readPhoto(directory, name)?.bytes.equals(bytes)) throw err;
    }
  }
}

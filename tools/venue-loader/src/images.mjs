/**
 * tools/venue-loader/src/images.mjs
 *
 * The WebP pipeline. Two renditions per venue, EXIF-free, deterministic keys:
 *
 * full max-width 1080, quality 82 → cover.webp, gallery_1.webp, gallery_2.webp …
 * thumb  max-width 400,  quality 78 → thumb.webp (always cut from the cover)
 *
 * Every source is sniffed by magic bytes (never by extension: two harvested
 * "photos" in data_feeding/assests are `<!DOCTYPE html>` pages wearing a .jpg
 * name), rejected if smaller than 100px on either axis, and staged *before* the
 * first upload, so a bad gallery image cannot leave half a venue published.
 *
 * EXIF is dropped because sharp only carries metadata through when
 * `withMetadata()` is called and we never call it — `rotate()` bakes the
 * orientation into the pixels first. Camera EXIF on venue photography is someone
 * else's GPS history, and it must not end up in a public bucket.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

export const FULL = Object.freeze({ label: 'full', maxWidth: 1080, quality: 82 });
export const THUMB = Object.freeze({ label: 'thumb', maxWidth: 400, quality: 78 });

/** Anything narrower or shorter than this is a thumbnail somebody re-downloaded. */
export const MIN_DIMENSION = 100;
export const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

/** Extensions the loader accepts, matched case-insensitively. */
export const SOURCE_EXTENSIONS = Object.freeze(['.jpg', '.jpeg', '.png', '.webp']);

const SIGNATURES = [
  { format: 'jpeg', test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    format: 'png',
    test: (b) =>
      b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v),
  },
  {
    format: 'webp',
    test: (b) =>
      b.length >= 12 &&
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
];

/** Decodable pictures the pipeline deliberately does not accept as source. */
const UNSUPPORTED_SIGNATURES = [
  { format: 'gif', test: (b) => b.length >= 3 && b.subarray(0, 3).toString('latin1') === 'GIF' },
  {
    format: 'tiff',
    test: (b) =>
      b.length >= 4 &&
      (b.subarray(0, 4).toString('latin1') === 'II*\0' ||
        b.subarray(0, 4).toString('latin1') === 'MM\0*'),
  },
  { format: 'bmp', test: (b) => b.length >= 2 && b.subarray(0, 2).toString('latin1') === 'BM' },
];

export class ImageError extends Error {
  constructor(reason, message) {
    super(message);
    this.name = 'ImageError';
    this.reason = reason;
  }
}

/** @returns {'jpeg'|'png'|'webp'|null} */
export function detectFormat(buffer) {
  for (const sig of SIGNATURES) if (sig.test(buffer)) return sig.format;
  return null;
}

/** @returns {'gif'|'tiff'|'bmp'|null} a real image we will not take as source */
export function detectUnsupportedFormat(buffer) {
  for (const sig of UNSUPPORTED_SIGNATURES) if (sig.test(buffer)) return sig.format;
  return null;
}

function assertInside(root, target) {
  const rel = path.relative(root, target);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ImageError(
      'path_escape',
      `refuses to read "${target}": it resolves outside --images-dir "${root}"`,
    );
  }
}

/**
 * Read a source file and prove it is a usable image.
 * @throws {ImageError} reason ∈ missing_file, empty_file, unreadable, not_an_image,
 * unsupported_format, corrupt_image, too_small, too_large, path_escape
 */
export async function inspectSource(file, { root } = {}) {
  if (root) assertInside(root, file);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch (err) {
    throw new ImageError('missing_file', `${file} does not exist (${err.code ?? err.message})`);
  }
  if (!stat.isFile()) throw new ImageError('missing_file', `${file} is not a regular file`);
  if (stat.size === 0) throw new ImageError('empty_file', `${file} is empty`);
  if (stat.size > MAX_SOURCE_BYTES) {
    throw new ImageError('too_large', `${file} is ${stat.size} bytes (limit ${MAX_SOURCE_BYTES})`);
  }

  let buffer;
  try {
    buffer = await fs.readFile(file);
  } catch (err) {
    throw new ImageError('unreadable', `${file}: ${err.message}`);
  }

  const sniffed = detectFormat(buffer);
  if (!sniffed) {
    const unsupported = detectUnsupportedFormat(buffer);
    if (unsupported) {
      throw new ImageError(
        'unsupported_format',
        `${file} is ${unsupported}; the pipeline accepts JPEG, PNG and WebP sources only`,
      );
    }
    throw new ImageError(
      'not_an_image',
      `${file} has no JPEG/PNG/WebP magic bytes (first bytes: ${buffer.subarray(0, 16).toString('latin1').replace(/\s/g, ' ')})`,
    );
  }
  const ext = path.extname(file).toLowerCase();
  if (!SOURCE_EXTENSIONS.includes(ext)) {
    throw new ImageError(
      'unsupported_format',
      `${file}: "${ext}" is not a supported source format`,
    );
  }

  let meta;
  try {
    meta = await sharp(buffer, { failOn: 'error' }).metadata();
  } catch (err) {
    throw new ImageError('corrupt_image', `${file} cannot be decoded: ${err.message}`);
  }
  if (!meta.width || !meta.height) {
    throw new ImageError('corrupt_image', `${file} reports no dimensions`);
  }
  if (meta.width < MIN_DIMENSION || meta.height < MIN_DIMENSION) {
    throw new ImageError(
      'too_small',
      `${file} is ${meta.width}x${meta.height}, under the ${MIN_DIMENSION}px floor`,
    );
  }
  if (meta.format !== sniffed) {
    throw new ImageError(
      'unsupported_format',
      `${file} sniffed as ${sniffed} but decodes as ${meta.format ?? 'unknown'}`,
    );
  }
  return { file, format: sniffed, width: meta.width, height: meta.height, bytes: buffer.length };
}

/**
 * One rendition. Output is always WebP with no metadata of any kind.
 *
 * Input goes through a Buffer, not a path: libvips memory-maps file input, and on
 * Windows that handle outlives the call, which makes cleanup (and re-runs) flaky.
 *
 * The resize decision uses the *auto-oriented* width: a 1600x900 JPEG flagged
 * Orientation 6 is really 900x1600, and resizing on the raw 1600 would upscale
 * it to 1080 wide and soften the card.
 *
 * @param {string} file
 * @param {{label: 'full'|'thumb', maxWidth: number, quality: number}} size
 */
export async function renderRendition(file, size) {
  const source = await fs.readFile(file);
  const image = sharp(source, { failOn: 'error' }).rotate();
  const meta = await image.metadata();
  const logicalWidth = meta.autoOrient?.width ?? meta.width;
  if (logicalWidth > size.maxWidth) {
    image.resize({ width: size.maxWidth, withoutEnlargement: true });
  }
  const out = await image.webp({ quality: size.quality, effort: 6 }).toBuffer({
    resolveWithObject: true,
  });
  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height,
    bytes: out.info.size,
    format: out.info.format,
    size: size.label,
  };
}

/**
 * Rendition jobs for one venue. `venue` is the normalized object from schema.mjs.
 * @param {object} venue
 * @param {string | null} imagesDir
 * @returns {Array<{role: string, source: string | null, key: string, size: object}>}
 */
export function planVenue(venue, imagesDir) {
  const images = venue.images ?? {};
  if (imagesDir === null || imagesDir === undefined) return [];
  const dir = images.dir ?? venue.slug;
  const job = (role, source, key, size) =>
    source && key ? { role, source: path.join(imagesDir, dir, source), key, size } : null;
  const jobs = [];
  const cover = job('cover', images.cover?.source, images.cover?.key, FULL);
  if (cover) jobs.push(cover);
  for (const gallery of images.gallery ?? []) {
    const full = job('gallery', gallery.source, gallery.key, FULL);
    if (full) jobs.push(full);
  }
  const thumb = job('thumb', images.thumb?.source, images.thumb?.key, THUMB);
  if (thumb) jobs.push(thumb);
  return jobs;
}

/**
 * Render a venue's renditions, then upload them.
 *
 * Two-phase on purpose: phase 1 is pure local CPU, so a corrupt or missing image
 * aborts the venue with `assets: []` and zero PutObject calls.
 *
 * @param {{venue: object, imagesDir: string | null, put?: (key: string, body: Buffer) => Promise<unknown>}} args
 * @returns {Promise<{assets: object[], problems: object[]}>}
 */
export async function optimiseVenue({ venue, imagesDir, put }) {
  const optional = venue.images?.optional === true;
  const problems = [];
  const staged = [];
  const failedSources = new Set();
  let fatal = false;

  for (const op of planVenue(venue, imagesDir)) {
    // thumb.webp shares its source with cover.webp: report the cause once.
    if (failedSources.has(op.source)) continue;
    try {
      await inspectSource(op.source, { root: imagesDir });
      const rend = await renderRendition(op.source, op.size);
      staged.push({
        role: op.role,
        key: op.key,
        source: op.source,
        bytes: rend.bytes,
        width: rend.width,
        height: rend.height,
        format: rend.format,
        buffer: rend.buffer,
      });
    } catch (err) {
      const reason = err instanceof ImageError ? err.reason : 'processing_failed';
      failedSources.add(op.source);
      problems.push({
        venue: venue.name,
        externalRef: venue.externalRef,
        key: op.key,
        source: op.source,
        reason,
        detail: err.message,
        blocking: !optional,
      });
      if (!optional) {
        fatal = true;
        break;
      }
    }
  }

  if (fatal || (optional && problems.length)) {
    // Abort before a single upload; optional venues degrade to "no images".
    return { assets: [], problems };
  }
  if (!staged.length) return { assets: [], problems };

  const assets = [];
  for (const item of staged) {
    if (put) await put(item.key, item.buffer);
    assets.push({
      role: item.role,
      key: item.key,
      bytes: item.bytes,
      width: item.width,
      height: item.height,
      format: item.format,
    });
  }
  return { assets, problems };
}

/**
 * Pre-flight every declared source file across the city, so a real run can fail
 * before it uploads anything at all.
 * @returns {Promise<{ok: boolean, missing: object[], optional: object[]}>}
 */
export async function preflightImages(dataset, imagesDir) {
  const missing = [];
  const optional = [];
  for (const venue of dataset.venues) {
    for (const op of planVenue(venue, imagesDir)) {
      try {
        await inspectSource(op.source, { root: imagesDir });
      } catch (err) {
        const entry = {
          venue: venue.name,
          externalRef: venue.externalRef,
          key: op.key,
          source: op.source,
          reason: err instanceof ImageError ? err.reason : 'unreadable',
          detail: err.message,
        };
        (venue.images?.optional ? optional : missing).push(entry);
      }
    }
  }
  return { ok: missing.length === 0, missing, optional };
}

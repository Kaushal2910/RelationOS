/**
 * tools/venue-loader/src/schema.mjs
 *
 * The gate. Nothing is uploaded to S3/R2 and nothing touches Postgres until a
 * city dataset passes here, so every rule reports *all* problems at once (an
 * actor loop that fails on the 38th venue wastes an entire upload run).
 *
 * Strict by design: unknown keys are errors. A misspelled `price_Level` or
 * `mood` would otherwise be silently dropped and quietly ship a half-empty card.
 */

import { MOOD_TAGS, PLACE_CATEGORIES, PLACE_SOURCES } from './enums.mjs';
import { VENUE_SLUG_PATTERN, cityKeyFor, externalRefFor, objectKey } from './slug.mjs';

export const SUPPORTED_SCHEMA_VERSION = 1;

const TOP_LEVEL_KEYS = [
  'schemaVersion',
  'city',
  'cityKey',
  'source',
  'defaults',
  'venues',
  'notes',
];
const VENUE_KEYS = [
  'externalRef',
  'name',
  'slug',
  'city',
  'category',
  'description',
  'area',
  'address',
  'lat',
  'lng',
  'priceLevel',
  'avgCostInr',
  'rating',
  'moods',
  'tags',
  'timings',
  'bookingUrl',
  'images',
  'curation',
  'source',
  'isActive',
];
const IMAGE_KEYS = ['dir', 'cover', 'gallery', 'optional', 'reason'];
const DEFAULT_KEYS = ['source', 'isActive', 'area'];

/** `_`-free, single path segment ending in a supported raster extension. */
export const SOURCE_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_. ()[-]*\.(jpe?g|png|webp)$/i;
const SUPPORTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp'];

const MAX = {
  name: 120,
  description: 600,
  area: 120,
  address: 300,
  bookingUrl: 500,
  moods: 5,
  tags: 12,
  gallery: 6,
  venues: 500,
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;

function checkUnknownKeys(obj, allowed, where, errors) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      errors.push(`${where}: unknown key "${key}" (allowed: ${allowed.join(', ')})`);
    }
  }
}

function checkString(value, where, { required, max, errors, warnings }) {
  if (value === undefined || value === null) {
    if (required) errors.push(`${where}: required string is missing`);
    return null;
  }
  if (typeof value !== 'string') {
    errors.push(`${where}: must be a string, got ${typeof value}`);
    return null;
  }
  if (value !== value.trim()) warnings.push(`${where}: has leading/trailing whitespace`);
  if (required && value.trim() === '') errors.push(`${where}: must not be blank`);
  if (max && value.length > max)
    errors.push(`${where}: ${value.length} chars exceeds limit ${max}`);
  return value;
}

/**
 * @typedef {object} NormalizedVenue
 * @property {string} externalRef 0023 slug, conflict target
 * @property {string} slug object-key folder segment
 * @property {string} cityKey places/<cityKey>/...
 * @property {{full: string, thumb: string|null, gallery: string[]}} keys  object keys written
 * @property {{full: string, thumb: string|null, gallery: string[]}} sources  files read
 */

/**
 * @param {unknown} raw parsed JSON
 * @param {{datasetPath?: string}} [meta]
 * @returns {{ok: boolean, errors: string[], warnings: string[], dataset: NormalizedDataset | null}}
 */
export function validateDataset(raw, meta = {}) {
  const errors = [];
  const warnings = [];
  const at = meta.datasetPath ?? 'dataset';

  if (!isObj(raw)) {
    return { ok: false, errors: [`${at}: dataset must be a JSON object`], warnings, dataset: null };
  }
  checkUnknownKeys(raw, TOP_LEVEL_KEYS, at, errors);

  if (raw.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    errors.push(
      `${at}.schemaVersion: expected ${SUPPORTED_SCHEMA_VERSION}, got ${JSON.stringify(raw.schemaVersion)}`,
    );
  }
  if (!isNonEmptyString(raw.city)) {
    errors.push(`${at}.city: required non-empty string (the value stored in places.city)`);
  }

  let expectedCityKey = null;
  if (typeof raw.city === 'string' && raw.city.trim() !== '') {
    try {
      expectedCityKey = cityKeyFor(raw.city);
    } catch (err) {
      errors.push(`${at}.city: ${err.message}`);
    }
    if (raw.cityKey !== undefined && raw.cityKey !== expectedCityKey) {
      errors.push(
        `${at}.cityKey: "${raw.cityKey}" does not match the derived key "${expectedCityKey}"`,
      );
    }
  }

  const defaults = raw.defaults ?? {};
  if (!isObj(defaults)) {
    errors.push(`${at}.defaults: must be an object`);
  } else {
    checkUnknownKeys(defaults, DEFAULT_KEYS, `${at}.defaults`, errors);
    if (defaults.source !== undefined && !PLACE_SOURCES.includes(defaults.source)) {
      errors.push(
        `${at}.defaults.source: "${defaults.source}" is not a place_source (${PLACE_SOURCES.join(', ')})`,
      );
    }
    if (defaults.isActive !== undefined && typeof defaults.isActive !== 'boolean') {
      errors.push(`${at}.defaults.isActive: must be a boolean`);
    }
  }

  if (!Array.isArray(raw.venues) || raw.venues.length === 0) {
    errors.push(`${at}.venues: must be a non-empty array`);
    return { ok: false, errors, warnings, dataset: null };
  }
  if (raw.venues.length > MAX.venues) {
    errors.push(`${at}.venues: ${raw.venues.length} exceeds the ${MAX.venues} venue guard`);
  }

  const seenRef = new Map();
  const seenSlug = new Map();
  const venues = [];

  raw.venues.forEach((v, i) => {
    const where = `${at}.venues[${i}]${isObj(v) && v.name ? ` (${v.name})` : ''}`;
    if (!isObj(v)) {
      errors.push(`${where}: must be an object`);
      return;
    }
    checkUnknownKeys(v, VENUE_KEYS, where, errors);

    const name = checkString(v.name, `${where}.name`, {
      required: true,
      max: MAX.name,
      errors,
      warnings,
    });
    const city = typeof v.city === 'string' && v.city.trim() ? v.city : raw.city;
    if (v.city !== undefined && typeof v.city !== 'string') {
      errors.push(`${where}.city: must be a string`);
    }
    if (typeof city === 'string' && city !== raw.city) {
      errors.push(`${where}.city: "${city}" differs from the dataset city "${raw.city}"`);
    }

    // ── enums ────────────────────────────────────────────────────────────
    if (!PLACE_CATEGORIES.includes(v.category)) {
      errors.push(
        `${where}.category: ${JSON.stringify(v.category)} is not a place_category enum value ` +
          `(${PLACE_CATEGORIES.join(', ')})`,
      );
    }
    if (v.source !== undefined && !PLACE_SOURCES.includes(v.source)) {
      errors.push(
        `${where}.source: ${JSON.stringify(v.source)} is not a place_source enum value ` +
          `(${PLACE_SOURCES.join(', ')})`,
      );
    }
    let moods = [];
    if (!Array.isArray(v.moods) || v.moods.length === 0) {
      errors.push(`${where}.moods: must be a non-empty array of mood_tag values`);
    } else {
      moods = v.moods;
      if (moods.length > MAX.moods) {
        errors.push(`${where}.moods: ${moods.length} exceeds ${MAX.moods}`);
      }
      const bad = moods.filter((m) => !MOOD_TAGS.includes(m));
      if (bad.length) {
        errors.push(
          `${where}.moods: ${bad.map((b) => JSON.stringify(b)).join(', ')} ` +
            `not in mood_tag (${MOOD_TAGS.join(', ')})`,
        );
      }
      const dupes = moods.filter((m, idx) => moods.indexOf(m) !== idx);
      if (dupes.length) errors.push(`${where}.moods: duplicates ${[...new Set(dupes)].join(', ')}`);
    }
    let tags = [];
    if (v.tags !== undefined) {
      if (!Array.isArray(v.tags) || v.tags.some((t) => !isNonEmptyString(t))) {
        errors.push(`${where}.tags: must be an array of non-empty strings`);
      } else {
        tags = v.tags.map((t) => t.trim().toLowerCase());
        if (tags.length > MAX.tags)
          errors.push(`${where}.tags: ${tags.length} exceeds ${MAX.tags}`);
        const dupes = tags.filter((t, idx) => tags.indexOf(t) !== idx);
        if (dupes.length)
          errors.push(`${where}.tags: duplicates ${[...new Set(dupes)].join(', ')}`);
      }
    }

    // ── numbers ──────────────────────────────────────────────────────────
    const intIn = (value, min, max) =>
      Number.isInteger(value) && value >= min && (max === undefined || value <= max);
    if (v.priceLevel !== undefined && !intIn(v.priceLevel, 1, 4)) {
      errors.push(`${where}.priceLevel: must be an integer 1..4 (places.price_level check)`);
    }
    if (v.avgCostInr !== undefined && !intIn(v.avgCostInr, 0, 1_000_000)) {
      errors.push(`${where}.avgCostInr: must be a non-negative integer`);
    }
    if (v.rating !== undefined) {
      const r = v.rating;
      if (typeof r !== 'number' || Number.isNaN(r) || r < 0 || r > 5) {
        errors.push(`${where}.rating: must be a number 0..5 (places.rating check)`);
      } else if (Math.round(r * 10) !== r * 10) {
        warnings.push(`${where}.rating: ${r} has more than one decimal (numeric(2,1) rounds)`);
      }
    }
    // ── coordinates ──────────────────────────────────────────────────────
    const hasLat = v.lat !== undefined && v.lat !== null;
    const hasLng = v.lng !== undefined && v.lng !== null;
    if (hasLat !== hasLng) {
      errors.push(`${where}: lat and lng must be provided together`);
    }
    if (hasLat && (typeof v.lat !== 'number' || v.lat < -90 || v.lat > 90)) {
      errors.push(`${where}.lat: must be a number in -90..90`);
    }
    if (hasLng && (typeof v.lng !== 'number' || v.lng < -180 || v.lng > 180)) {
      errors.push(`${where}.lng: must be a number in -180..180`);
    }

    checkString(v.description, `${where}.description`, {
      required: false,
      max: MAX.description,
      errors,
      warnings,
    });
    checkString(v.area, `${where}.area`, {
      required: false,
      max: MAX.area,
      errors,
      warnings,
    });
    checkString(v.address, `${where}.address`, {
      required: false,
      max: MAX.address,
      errors,
      warnings,
    });
    if (v.bookingUrl !== undefined && v.bookingUrl !== null) {
      checkString(v.bookingUrl, `${where}.bookingUrl`, {
        required: false,
        max: MAX.bookingUrl,
        errors,
        warnings,
      });
      if (typeof v.bookingUrl === 'string' && !/^https?:\/\//i.test(v.bookingUrl)) {
        errors.push(`${where}.bookingUrl: must be an http(s) URL`);
      }
    }
    if (v.timings !== undefined && v.timings !== null && !isObj(v.timings)) {
      errors.push(`${where}.timings: must be a JSON object (places.timings jsonb)`);
    }
    if (v.isActive !== undefined && typeof v.isActive !== 'boolean') {
      errors.push(`${where}.isActive: must be a boolean`);
    }

    // ── identity: slug + external_ref ────────────────────────────────────
    let slug = null;
    if (v.slug === undefined) {
      errors.push(`${where}.slug: required (names the places/<city>/<slug>/ object folder)`);
    } else if (typeof v.slug !== 'string' || !VENUE_SLUG_PATTERN.test(v.slug)) {
      errors.push(
        `${where}.slug: "${v.slug}" must match ${VENUE_SLUG_PATTERN} (lowercase, no spaces, ≤63 chars)`,
      );
    } else {
      slug = v.slug;
      if (seenSlug.has(slug)) {
        errors.push(
          `${where}.slug: duplicate "${slug}", first seen at venues[${seenSlug.get(slug)}]`,
        );
      } else {
        seenSlug.set(slug, i);
      }
    }

    const derived = name === null ? null : externalRefFor(city, name);
    if (derived === null) {
      errors.push(
        `${where}: external_ref would be NULL for city/name — unusable as a conflict key`,
      );
    }
    if (v.externalRef !== undefined && v.externalRef !== derived) {
      errors.push(
        `${where}.externalRef: "${v.externalRef}" does not match the 0023 slug formula, ` +
          `which yields "${derived}"`,
      );
    }
    const externalRef = derived;
    if (externalRef) {
      if (seenRef.has(externalRef)) {
        errors.push(
          `${where}.externalRef: duplicate "${externalRef}", first seen at venues[${seenRef.get(externalRef)}]`,
        );
      } else {
        seenRef.set(externalRef, i);
      }
    }

    // ── images ───────────────────────────────────────────────────────────
    const images = { dir: slug, cover: null, thumb: null, gallery: [], optional: false };
    if (v.images !== undefined) {
      if (!isObj(v.images)) {
        errors.push(`${where}.images: must be an object`);
      } else {
        checkUnknownKeys(v.images, IMAGE_KEYS, `${where}.images`, errors);
        if (v.images.dir !== undefined) {
          if (typeof v.images.dir !== 'string' || !VENUE_SLUG_PATTERN.test(v.images.dir)) {
            errors.push(
              `${where}.images.dir: "${v.images.dir}" must be a single safe path segment`,
            );
          } else {
            images.dir = v.images.dir;
          }
        }
        if (v.images.optional !== undefined && typeof v.images.optional !== 'boolean') {
          errors.push(`${where}.images.optional: must be a boolean`);
        } else if (v.images.optional === true) {
          images.optional = true;
        }
        checkString(v.images.reason, `${where}.images.reason`, {
          required: false,
          max: 200,
          errors,
          warnings,
        });

        const cleanFile = (value, field) => {
          if (value === undefined || value === null) return null;
          if (typeof value !== 'string') {
            errors.push(`${where}.images.${field}: must be a string filename`);
            return null;
          }
          if (!SOURCE_FILE_PATTERN.test(value) || !SUPPORTED_EXTENSIONS.includes(extOf(value))) {
            errors.push(
              `${where}.images.${field}: "${value}" must be a bare filename ending in ` +
                `${SUPPORTED_EXTENSIONS.join('/')}`,
            );
            return null;
          }
          return value;
        };

        const cover = cleanFile(v.images.cover, 'cover');
        if (cover)
          images.cover = { source: cover, key: objectKey(expectedCityKey, slug, 'cover.webp') };
        if (v.images.gallery !== undefined) {
          if (!Array.isArray(v.images.gallery)) {
            errors.push(`${where}.images.gallery: must be an array of filenames`);
          } else {
            if (v.images.gallery.length > MAX.gallery) {
              errors.push(
                `${where}.images.gallery: ${v.images.gallery.length} exceeds ${MAX.gallery}`,
              );
            }
            v.images.gallery.forEach((file, gi) => {
              const cleaned = cleanFile(file, `gallery[${gi}]`);
              if (!cleaned) return;
              images.gallery.push({
                source: cleaned,
                position: gi + 1,
                key: objectKey(expectedCityKey, slug, `gallery_${gi + 1}.webp`),
              });
            });
          }
        }
      }
    }
    if (images.cover) {
      images.thumb = {
        source: images.cover.source,
        key: objectKey(expectedCityKey, slug, 'thumb.webp'),
      };
    }
    if (!images.cover && !images.gallery.length && !images.optional) {
      warnings.push(`${where}: no images declared — only the places row will be written`);
    }

    if (v.curation !== undefined) {
      if (!isObj(v.curation)) {
        errors.push(`${where}.curation: must be an object`);
      } else {
        checkString(v.curation.reason, `${where}.curation.reason`, {
          required: false,
          max: 400,
          errors,
          warnings,
        });
        if (
          v.curation.replacedMoods !== undefined &&
          (!Array.isArray(v.curation.replacedMoods) ||
            v.curation.replacedMoods.some((m) => typeof m !== 'string'))
        ) {
          errors.push(`${where}.curation.replacedMoods: must be an array of strings`);
        } else if (Array.isArray(v.curation.replacedMoods)) {
          const leftovers = v.curation.replacedMoods.filter((m) => MOOD_TAGS.includes(m));
          if (leftovers.length) {
            errors.push(
              `${where}.curation.replacedMoods: ${leftovers.join(', ')} are valid mood_tag values ` +
                `and should not have been replaced`,
            );
          }
        }
      }
    }

    venues.push({
      index: i,
      externalRef,
      name,
      slug,
      city: typeof city === 'string' ? city : null,
      cityKey: expectedCityKey,
      category: v.category,
      description: typeof v.description === 'string' ? v.description.trim() : null,
      area: typeof v.area === 'string' ? v.area.trim() : (defaults.area ?? null),
      address: typeof v.address === 'string' ? v.address.trim() : null,
      lat: hasLat ? v.lat : null,
      lng: hasLng ? v.lng : null,
      priceLevel: v.priceLevel ?? null,
      avgCostInr: v.avgCostInr ?? null,
      rating: v.rating ?? null,
      moods,
      tags,
      timings: v.timings ?? null,
      bookingUrl: typeof v.bookingUrl === 'string' ? v.bookingUrl : null,
      source: v.source ?? defaults.source ?? 'manual',
      isActive: typeof v.isActive === 'boolean' ? v.isActive : (defaults.isActive ?? true),
      images,
      curation: v.curation ?? null,
    });
  });

  if (expectedCityKey === null) {
    errors.unshift(`${at}.city: cannot derive an object-key prefix — aborting`);
  }

  const dataset = errors.length
    ? null
    : {
        path: at,
        city: raw.city,
        cityKey: expectedCityKey,
        notes: raw.notes ?? null,
        source: isObj(raw.source) ? raw.source : null,
        venues,
        counts: {
          venues: venues.length,
          withImages: venues.filter((v) => v.images.cover || v.images.gallery.length).length,
          imageObjects: venues.reduce(
            (n, v) =>
              n + (v.images.cover ? 1 : 0) + (v.images.thumb ? 1 : 0) + v.images.gallery.length,
            0,
          ),
        },
      };

  return { ok: errors.length === 0, errors, warnings, dataset };
}

function extOf(file) {
  const idx = file.lastIndexOf('.');
  return idx === -1 ? '' : file.slice(idx).toLowerCase();
}

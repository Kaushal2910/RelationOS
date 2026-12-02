/**
 * Legal copy + consent constants (PR 1.2).
 * `TODO(PR-3.2)` — swap the placeholder URLs for the production legal pages.
 */
export const TERMS_VERSION = '2026-02-14';
export const TERMS_URL = 'https://relationos.app/legal/terms'; // TODO(PR-3.2)
export const PRIVACY_URL = 'https://relationos.app/legal/privacy'; // TODO(PR-3.2)
export const GUIDELINES_URL = 'https://relationos.app/legal/guidelines'; // TODO(PR-3.2)

/**
 * UTC-safe "is this birth date at least 18 years old today?" check.
 *
 * Mirrors migration 0023's Postgres trigger (`birth_date > carbon_date -
 * interval '18 years'`), but pure date math on the Y-M-D components in UTC —
 * `new Date('YYYY-MM-DD')` parses to the epoch-midnight of that exact day,
 * and age boundaries are computed against the current UTC date so a local
 * timezone offset can never flip the verdict around midnight.
 *
 * Returns false for null / malformed / invalid calendar dates (e.g. 2000-02-31).
 */
export function isAdult18(birthDate: string | null | undefined): boolean {
  if (!birthDate) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate.trim());
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  const epochMidnight = new Date(`${year}-${match[2]}-${match[3]}T00:00:00.000Z`);
  if (Number.isNaN(epochMidnight.getTime())) return false;
  // Round-trip through UTC components to reject impossible dates like 02-31.
  if (
    epochMidnight.getUTCFullYear() !== year ||
    epochMidnight.getUTCMonth() + 1 !== month ||
    epochMidnight.getUTCDate() !== day
  ) {
    return false;
  }

  const now = new Date();
  const eighteenth = Date.UTC(year + 18, epochMidnight.getUTCMonth(), epochMidnight.getUTCDate());
  // "18 years old today" inclusive: born 2008-02-14 counts on 2026-02-14 UTC.
  return now.getTime() >= eighteenth;
}

/** All accepted-consent timestamps are derived from a single "now". */
export function consentTimestamps(now = new Date()): {
  ageVerifiedAt: string;
  termsAcceptedAt: string;
  privacyAcceptedAt: string;
} {
  const iso = now.toISOString();
  return {
    ageVerifiedAt: iso,
    termsAcceptedAt: iso,
    privacyAcceptedAt: iso,
  };
}

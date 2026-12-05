/**
 * Legal copy + consent constants.
 *
 * The documents themselves live in `docs/legal/*.html` (static, no build step)
 * and are published at the URLs below — see `docs/store-submission.md` for the
 * hosting checklist. `TERMS_VERSION` is the revision stamped onto
 * `profiles.terms_version` at onboarding; bump it whenever the Terms change so
 * an accepted version can never be confused with the current one.
 */
export const TERMS_VERSION = '2026-02-14';

const LEGAL_BASE_URL = 'https://relationos.app/legal';

export const TERMS_URL = `${LEGAL_BASE_URL}/terms-of-service`;
export const PRIVACY_URL = `${LEGAL_BASE_URL}/privacy-policy`;
export const GUIDELINES_URL = `${LEGAL_BASE_URL}/community-guidelines`;
/**
 * Public account-deletion page. Google Play's Data Safety form requires a web
 * URL that explains deletion for users who no longer have the app installed.
 */
export const DELETE_ACCOUNT_URL = `${LEGAL_BASE_URL}/delete-account`;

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

/**
 * All accepted-consent timestamps are derived from a single "now", so the four
 * consent rows on `profiles` can never straddle a clock tick. `0026` added the
 * guidelines timestamp; `0027` persists the version alongside them.
 */
export function consentTimestamps(now = new Date()): {
  ageVerifiedAt: string;
  termsAcceptedAt: string;
  privacyAcceptedAt: string;
  contentGuidelinesAcceptedAt: string;
  termsVersion: string;
} {
  const iso = now.toISOString();
  return {
    ageVerifiedAt: iso,
    termsAcceptedAt: iso,
    privacyAcceptedAt: iso,
    contentGuidelinesAcceptedAt: iso,
    termsVersion: TERMS_VERSION,
  };
}

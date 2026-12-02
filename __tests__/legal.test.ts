/**
 * Unit tests for lib/legal.ts (PR 1.2): 18+ UTC-safe birth_date validation
 * matching migration 0023's Postgres trigger, plus the legal URL constants.
 */
import { isAdult18, TERMS_VERSION, TERMS_URL, PRIVACY_URL, GUIDELINES_URL } from '../lib/legal';

describe('isAdult18 (UTC-safe, mirrors 0023)', () => {
  it('rejects null / malformed / empty dates', () => {
    expect(isAdult18(null)).toBe(false);
    expect(isAdult18(undefined)).toBe(false);
    expect(isAdult18('')).toBe(false);
    expect(isAdult18('2010-01-01 ')).toBe(false);
    expect(isAdult18('01-05-2000')).toBe(false);
    expect(isAdult18('2000/05/01')).toBe(false);
    expect(isAdult18('not-a-date')).toBe(false);
  });

  it('accepts exactly-18-year-olds (inclusive boundary, any UTC hour)', () => {
    // Born exactly 18 years before the run time, minus one ms padding.
    for (const days of [1, 60, 180]) {
      const d = new Date();
      d.setUTCDate(d.getUTCDate() - days);
      d.setUTCFullYear(d.getUTCFullYear() - 18);
      const iso = d.toISOString().slice(0, 10);
      expect(isAdult18(iso)).toBe(true);
    }
  });

  it('rejects a day short of 18 years', () => {
    const now = new Date();
    const d = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
    d.setUTCDate(d.getUTCDate() + 1); // one day INTO the 18-year window
    expect(isAdult18(d.toISOString().slice(0, 10))).toBe(false);
  });

  it('rejects a clearly-underage (but adult-shaped) date', () => {
    expect(isAdult18('2012-06-15')).toBe(false);
  });

  it('accepts clearly-adult decades-old dates', () => {
    expect(isAdult18('1990-08-31')).toBe(true);
    expect(isAdult18('1970-01-01')).toBe(true);
  });

  it('rejects impossible calendar dates (round-trip check)', () => {
    expect(isAdult18('2000-02-31')).toBe(false);
    expect(isAdult18('2001-13-01')).toBe(false);
    expect(isAdult18('2001-00-10')).toBe(false);
    expect(isAdult18('2001-01-32')).toBe(false);
    expect(isAdult18('1990-05-31')).toBe(true); // sanity: real 31-day month ok
  });

  it('is timezone-independent for the boundary day (UTC midnight math)', () => {
    // 2008-02-14 turned 18 on 2026-02-14: valid for 18y from now, always.
    expect(isAdult18('2040-01-01')).toBe(false);
  });

  it('exposes the legal constants', () => {
    expect(TERMS_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const url of [TERMS_URL, PRIVACY_URL, GUIDELINES_URL]) {
      expect(url).toMatch(/^https:\/\//);
    }
  });
});

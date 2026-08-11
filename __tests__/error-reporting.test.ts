/**
 * Logger → remote error reporting tests (2026-08-10).
 *
 * Asserts that logger.error() forwards a REDACTED entry to reportRemoteError
 * (the batched, fire-and-forget Supabase sink behind migration 0021), that
 * info/warn/debug never ship, and that a throwing sink can't crash the app.
 *
 * lib/errorReporting is mocked so no Supabase client / network / timers are
 * touched (the real module also disables itself under jest anyway).
 */
import { logger } from '../lib/logger';
import { reportRemoteError } from '../lib/errorReporting';

jest.mock('../lib/errorReporting', () => ({
  reportRemoteError: jest.fn(),
}));

const mockReport = reportRemoteError as jest.Mock;

beforeEach(() => {
  mockReport.mockClear();
});

describe('logger → error_logs reporting', () => {
  it('ships a structured error entry on logger.error', () => {
    logger.error('deck failed', new Error('boom'));

    expect(mockReport).toHaveBeenCalledTimes(1);
    const entry = mockReport.mock.calls[0][0];
    expect(entry.level).toBe('error');
    expect(entry.msg).toBe('deck failed');
    expect(entry.error).toEqual({ message: 'boom', name: 'Error' });
    expect(typeof entry.stack).toBe('string');
    expect(typeof entry.ts).toBe('number');
  });

  it('never ships info/warn/debug entries', () => {
    logger.info('app initialised');
    logger.warn('fallback used');
    logger.debug('trace only');

    expect(mockReport).not.toHaveBeenCalled();
  });

  it('redacts sensitive keys and emails before shipping', () => {
    logger.error('signup failed', new Error('contact support@example.com'), {
      email: 'user@example.com',
      token: 'abc123',
      harmless: 'ok',
    });

    const entry = mockReport.mock.calls[0][0];
    expect(entry.data.email).toBe('[REDACTED]');
    expect(entry.data.token).toBe('[REDACTED]');
    expect(entry.data.harmless).toBe('ok');
    expect(entry.error.message).toBe('contact [REDACTED_EMAIL]');
  });

  it('still logs to console (JSON line) even when reporting is mocked out', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      logger.error('visible locally', new Error('x'));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(JSON.parse(spy.mock.calls[0][0] as string).msg).toBe('visible locally');
    } finally {
      spy.mockRestore();
    }
  });

  it('never throws even if the reporting sink itself throws', () => {
    mockReport.mockImplementationOnce(() => {
      throw new Error('sink down');
    });

    expect(() => logger.error('boom', new Error('x'))).not.toThrow();
    expect(mockReport).toHaveBeenCalledTimes(1);
  });
});

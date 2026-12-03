import { describe, expect, test } from 'bun:test';

import { errorActions, errorKind } from './error-kind';

const api = (statusCode: number, message: string, responseBody?: string) => Object.assign(new Error(message), { statusCode, responseBody });

describe('errorKind', () => {
  test('names the usual provider failures', () => {
    expect(errorKind(api(401, 'Authentication Fails (no such user)'))).toBe('auth');
    expect(errorKind(api(402, 'Insufficient Balance'))).toBe('quota');
    expect(errorKind(api(429, 'Too Many Requests'))).toBe('rateLimit');
    expect(errorKind(api(404, 'Model Not Exist'))).toBe('model');
    expect(errorKind(api(503, 'Service Unavailable'))).toBe('server');
    expect(errorKind(api(400, 'This model maximum context length is 65536 tokens'))).toBe('overflow');
  });

  test('a dropped connection is network, a refusal before the call is setup', () => {
    expect(errorKind(new Error('fetch failed: java.net.SocketException: Connection reset'))).toBe('network');
    expect(errorKind(new Error('No API key'), { setup: true })).toBe('setup');
    expect(errorKind(new Error('something odd'))).toBe('unknown');
  });

  test('settings only where the fix is there; feedback unless it is the user\'s own setup or balance', () => {
    expect(errorActions('auth')).toEqual({ settings: true, feedback: true });
    expect(errorActions('network')).toEqual({ settings: false, feedback: true });
    expect(errorActions('quota')).toEqual({ settings: true, feedback: false });
  });
});

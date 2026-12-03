import { describe, expect, test } from 'bun:test';

import { isNetworkError, withNetworkRetry } from './network-retry';

// What expo/fetch throws (winter/fetch/FetchErrors.ts): a plain Error named by its message.
const fetchError = (message: string) => new Error(`fetch failed: ${message}`);

describe('isNetworkError', () => {
  test('recognises what expo/fetch and other clients throw when the connection breaks', () => {
    expect(isNetworkError(fetchError('java.net.SocketException: Connection reset'))).toBe(true);
    expect(isNetworkError(new Error('unexpected end of stream on https://api.deepseek.com/...'))).toBe(true);
    expect(isNetworkError(new TypeError('Network request failed'))).toBe(true);
    expect(isNetworkError(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(true);
    expect(isNetworkError(new Error('wrapped', { cause: fetchError('timeout') }))).toBe(true);
  });

  test('a stop, an HTTP error answer or a bug is not a network error', () => {
    expect(isNetworkError(fetchError('The operation was aborted.'))).toBe(false);
    expect(isNetworkError(Object.assign(new Error('Unauthorized'), { statusCode: 401 }))).toBe(false);
    expect(isNetworkError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(false);
  });
});

describe('withNetworkRetry', () => {
  test('retries a request that failed before any response, then returns the answer', async () => {
    let calls = 0;
    const f = withNetworkRetry((async () => {
      calls++;
      if (calls < 3) throw fetchError('Software caused connection abort');
      return new Response('ok');
    }) as unknown as typeof fetch, [0, 0]);
    expect(await (await f('https://x')).text()).toBe('ok');
    expect(calls).toBe(3);
  });

  test('gives up after the last retry and never retries other errors or a stop', async () => {
    let calls = 0;
    const broken = withNetworkRetry((async () => {
      calls++;
      throw fetchError('Connection reset');
    }) as unknown as typeof fetch, [0, 0]);
    await expect(broken('https://x')).rejects.toThrow('Connection reset');
    expect(calls).toBe(3);

    calls = 0;
    const bug = withNetworkRetry((async () => {
      calls++;
      throw new Error('bad request body');
    }) as unknown as typeof fetch, [0, 0]);
    await expect(bug('https://x')).rejects.toThrow('bad request body');
    expect(calls).toBe(1);

    calls = 0;
    const stop = new AbortController();
    stop.abort();
    const stopped = withNetworkRetry((async () => {
      calls++;
      throw fetchError('Connection reset');
    }) as unknown as typeof fetch, [0, 0]);
    await expect(stopped('https://x', { signal: stop.signal })).rejects.toThrow();
    expect(calls).toBe(1);
  });
});

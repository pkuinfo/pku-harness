/**
 * Model requests that survive a network switch (a VPN node change, Wi-Fi ↔ mobile data).
 *
 * expo/fetch runs on React Native's shared OkHttp client, which keeps connections alive for reuse.
 * When the route under them changes, those sockets die silently: the request in flight breaks,
 * and the next one may be written to a dead pooled connection. The native error reaches JS as a
 * `FetchError` ("fetch failed: …", no name, no code) that the AI SDK doesn't recognise as a
 * network error, so it never retries.
 * This wrapper retries a request that failed before any response arrived; OkHttp drops a broken
 * connection from its pool, so the retry opens a fresh one over the new route.
 */

const DELAYS_MS = [400, 1500];

/** An error thrown by fetch itself (no response): connection, DNS, TLS or timeout. Not an abort. */
export function isNetworkError(e: unknown): boolean {
  for (let cur = e, depth = 0; cur instanceof Error && depth < 5; cur = (cur as { cause?: unknown }).cause, depth++) {
    if (cur.name === 'AbortError' || /aborted|cancell?ed/i.test(cur.message)) return false;
    // expo/fetch: `FetchError` (name not set) with "fetch failed: <native message>".
    if (cur.name === 'FetchError' || /^fetch failed\b/i.test(cur.message)) return true;
    if (cur instanceof TypeError && /fetch failed|failed to fetch|network request failed/i.test(cur.message)) return true;
    const code = (cur as { code?: unknown }).code;
    if (typeof code === 'string' && /^(ECONN|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|ENETUNREACH|UND_ERR_)/.test(code)) return true;
    if (/Cannot connect to API|socket|connection (reset|refused|closed|abort)|unexpected end of stream|stream was reset|timed? ?out|unable to resolve host|failed to connect|network is unreachable|software caused connection abort|ssl|handshake/i.test(cur.message)) return true;
  }
  return false;
}

const sleep = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

/** `fetch` that retries (twice, after 0.4 s and 1.5 s) when the request fails before a response. */
export function withNetworkRetry(base: typeof fetch, delays: readonly number[] = DELAYS_MS): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await base(input, init);
      } catch (e) {
        if (init?.signal?.aborted || attempt >= delays.length || !isNetworkError(e)) throw e;
        await sleep(delays[attempt], init?.signal);
      }
    }
  }) as typeof fetch;
}

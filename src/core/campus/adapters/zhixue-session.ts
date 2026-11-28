/**
 * 小北智学 (zx.pku.edu.cn) session rules, pkucli docs/portal-apps-api.md §2. Pure, unit-tested.
 * - POST/PUT/DELETE send `X-CSRF-Token` = the last `x-csrf-token` response header (any response).
 * - Errors are `{ error_code, error_msg }`; HTTP 401 or error_code 1003 = the session is gone.
 */

/** The CSRF token to keep after a response: its `x-csrf-token` header, else the previous one. */
export function captureCsrf(headers: Record<string, string> | null | undefined, previous: string | null): string | null {
  if (!headers) return previous;
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === 'x-csrf-token' && v) return v;
  }
  return previous;
}

/** Methods that must carry the CSRF header. */
export const needsCsrf = (method: string | undefined) => method != null && method.toUpperCase() !== 'GET';

/** True when the answer says the session is gone (sign in again). An SSE body is never JSON. */
export function zhixueSessionLost(status: number, body: string): boolean {
  if (status === 401) return true;
  const head = body.trimStart();
  if (!head.startsWith('{')) return false;
  try {
    return (JSON.parse(body) as { error_code?: unknown }).error_code === 1003;
  } catch {
    return false;
  }
}

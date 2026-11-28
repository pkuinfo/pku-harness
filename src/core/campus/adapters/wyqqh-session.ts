/**
 * 畅行清华 (wyqqh.pku.edu.cn) session rules, pkucli docs/portal-apps-api.md §4. Pure, unit-tested.
 * The service is one HTML consent page (「我的当前授权状态：同意 / 不同意」); the hand-off token
 * lands in the callback URL and the page keeps a JSESSIONID.
 */

export const WYQQH_BASE = 'https://wyqqh.pku.edu.cn';

/** The URL without its single-use `token` (and `_rand`) parameters, to reload the page later. */
export function stripHandoff(url: string): string {
  const [base, query = ''] = url.split('#')[0].split('?');
  const kept = query.split('&').filter((p) => p && !/^(token|_rand)=/.test(p));
  return kept.length ? `${base}?${kept.join('&')}` : base;
}

/** True when a response is the IAAA / portal sign-in page instead of the app (the session is gone). */
export function wyqqhSessionLost(status: number, url: string, body: string): boolean {
  if (status === 401 || status === 403) return true;
  if (/^https?:\/\/(iaaa|portal)\.pku\.edu\.cn\//i.test(url)) return true;
  return !url.startsWith(WYQQH_BASE) && /iaaa\.pku\.edu\.cn/.test(body.slice(0, 2000));
}

/** Absolute wyqqh URL for a plugin path ('/' = the page the hand-off landed on), or null for other hosts. */
export function wyqqhUrl(input: string, landing: string | null): string | null {
  if (/^https?:\/\//i.test(input)) return input.startsWith(`${WYQQH_BASE}/`) || input === WYQQH_BASE ? input : null;
  if (input === '' || input === '/') return landing ?? `${WYQQH_BASE}/`;
  return `${WYQQH_BASE}${input.startsWith('/') ? '' : '/'}${input}`;
}

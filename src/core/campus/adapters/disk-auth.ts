import type { StoredCookie } from '../../../../modules/campus-http';

/**
 * Pure helpers of the 北大网盘 (AnyShare 7) adapter, kept free of native modules so bun can test
 * them. The flow itself is documented in disk.ts.
 */

export const DISK_ORIGIN = 'https://disk.pku.edu.cn';
export const ACCESS_COOKIE = 'client.oauth2_token';
export const REFRESH_COOKIE = 'client.oauth2_refresh_token';
export const API_PREFIX = '/api/efast/v1/';

/** Step 1: the web client's login entry; `redirect` must be a path or the callback 400s (state check). */
export const LOGIN_ENTRY = `${DISK_ORIGIN}/anyshare/oauth2/login?redirect=%2Fanyshare%2F`;
export const REFRESH_URL = `${DISK_ORIGIN}/anyshare/oauth2/login/refreshToken?isforced=true`;

export const resolveUrl = (location: string, base: string) => {
  if (/^https?:\/\//i.test(location)) return location;
  const origin = /^https?:\/\/[^/]+/i.exec(base)?.[0] ?? '';
  return location.startsWith('/') ? origin + location : base.replace(/[^/]*([?#].*)?$/, '') + location;
};

export const queryParam = (url: string, name: string) => {
  const m = new RegExp(`[?&]${name}=([^&#]*)`).exec(url);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1].replace(/\+/g, ' '));
  } catch {
    return null;
  }
};

/** Hydra's login_challenge from the URL the login entry ends on (/oauth2/signin?login_challenge=C). */
export const loginChallenge = (url: string) => queryParam(url, 'login_challenge') || null;

/** The cookie the web page's “统一认证登录” button writes before going to IAAA. */
export function challengeCookie(challenge: string, now = Date.now()): StoredCookie {
  return { name: 'login_challenge', value: challenge, domain: 'disk.pku.edu.cn', path: '/', expiresAt: now + 30 * 60_000, secure: false, httpOnly: false, hostOnly: true };
}

/** Step 4: IAAA's redirect convention on /oauth2/signin; the server finishes Hydra login/consent from it. */
export const signinCallbackUrl = (token: string, rand = Math.random()) => `${DISK_ORIGIN}/oauth2/signin?_rand=${rand}&token=${encodeURIComponent(token)}`;

/** A plugin path (or full URL) → an absolute efast API URL, or null when it points anywhere else. */
export function apiUrl(input: string): string | null {
  const url = input.startsWith('http') ? input : `${DISK_ORIGIN}${input.startsWith('/') ? '' : '/'}${input}`;
  if (!url.startsWith(`${DISK_ORIGIN}${API_PREFIX}`)) return null;
  const path = url.slice(DISK_ORIGIN.length).split(/[?#]/)[0];
  if (/(^|\/)\.\.?(\/|$)|%2e|%2f|\\/i.test(path)) return null;
  return url;
}

/** Both token cookies must be present (and non-empty) for a sign-in to count. */
export const hasTokens = (access: string | null | undefined, refresh: string | null | undefined) => Boolean(access) && Boolean(refresh);

/** The refreshToken endpoint answers `{ code: 200 }` on success. */
export function refreshOk(status: number, body: string) {
  if (status < 200 || status >= 300) return false;
  try {
    return (JSON.parse(body) as { code?: number }).code === 200;
  } catch {
    return false;
  }
}

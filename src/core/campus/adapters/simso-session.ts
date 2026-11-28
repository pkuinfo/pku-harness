/**
 * simso.pku.edu.cn (学生信息服务) session rules, pkucli docs/portal-services-api.md §2.1. Pure,
 * unit-tested. Mirrors the site's own axios wrapper (bundle ssapitrpt.*.js request interceptor):
 * every call goes under /ssapi with `sid` and `_sk` query parameters, except /simsoLogin.
 */

export const SIMSO_BASE = 'https://simso.pku.edu.cn';
/** The portal page the first sign-in goes through; the answer works for every simso page. */
export const SIMSO_PORTLET = 'sadEpiVisitorAppt';
/** The 出入校 form pages (applications need file uploads), opened in the browser. */
export const SIMSO_ENTRY_PORTLET = 'stuCampusExEnReq';

/** Paths a plugin may not call: they hand out the sid or end the session. */
const BLOCKED = /^\/ssapi\/(simsoLogin|getLoginInfo|logout|extLogin)(\?|$|\/)/;

/** Normalise a plugin's path or URL to an absolute /ssapi URL on simso, or null when not allowed. */
export function simsoUrl(input: string): string | null {
  let path: string;
  if (/^https?:\/\//i.test(input)) {
    if (!input.startsWith(`${SIMSO_BASE}/`)) return null;
    path = input.slice(SIMSO_BASE.length);
  } else {
    path = input.startsWith('/') ? input : `/${input}`;
  }
  if (!path.startsWith('/ssapi/')) path = `/ssapi${path}`;
  if (BLOCKED.test(path) || path.includes('..')) return null;
  return `${SIMSO_BASE}${path}`;
}

/** Add `sid` and `_sk` (the student id) like the site's request interceptor; existing params win. */
export function withSession(url: string, sid: string, sk: string): string {
  const [base, query = ''] = url.split('?');
  const have = new Set(query.split('&').map((p) => p.split('=')[0]));
  const extra = [`sid=${encodeURIComponent(sid)}`, `_sk=${encodeURIComponent(sk)}`].filter((p) => !have.has(p.split('=')[0]));
  const all = [...extra, query].filter(Boolean).join('&');
  return all ? `${base}?${all}` : base;
}

/** The `page` of a simso hand-off Location (`…/pages/index.html?page=<id>.html&token=…`). */
export function pageFromLocation(location: string | null | undefined): string {
  const m = location ? /[?&]page=([^&#]+)/.exec(location) : null;
  try {
    return m ? decodeURIComponent(m[1]) : `${SIMSO_PORTLET}.html`;
  } catch {
    return `${SIMSO_PORTLET}.html`;
  }
}

/** `{ success:false, errorCode: 2 | 3 | 5 }` (login failed / session gone / shared) or HTTP 401 → sign in again. */
export function simsoSessionLost(status: number, body: string): boolean {
  if (status === 401) return true;
  const head = body.trimStart();
  if (!head.startsWith('{')) return false;
  try {
    const j = JSON.parse(body) as { success?: unknown; errorCode?: unknown };
    return j.success === false && (j.errorCode === 2 || j.errorCode === 3 || j.errorCode === 5);
  } catch {
    return false;
  }
}

/** The sid and student id from a /simsoLogin answer, or null when it failed. */
export function parseLogin(body: string): { sid: string; xh: string } | null {
  try {
    const j = JSON.parse(body) as { success?: boolean; sid?: unknown; xh?: unknown };
    return j.success && typeof j.sid === 'string' && j.sid && typeof j.xh === 'string' && j.xh ? { sid: j.sid, xh: j.xh } : null;
  } catch {
    return null;
  }
}

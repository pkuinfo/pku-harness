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

/**
 * The only /ssapi paths a plugin may call: the ones the campus-access (学生预约访客, 学生出入校) and
 * grades (CET) plugins use. Anything else (simsoLogin, getLoginInfo, logout, …) is refused, so the
 * sid and the session never reach a plugin.
 */
const VISITOR = '/ssapi/stuaffair/epiVisitorAppt';
const ENTRY = '/ssapi/stuaffair/epiApply';
export const SIMSO_PATHS: readonly string[] = [
  `${VISITOR}/getSqzt`,
  `${VISITOR}/getJqyyrList`,
  `${VISITOR}/getSqxxHis`,
  `${VISITOR}/getSqxx`,
  `${VISITOR}/saveSqxx`,
  `${VISITOR}/sendEcyzCode`,
  `${VISITOR}/submitSqxx`,
  `${VISITOR}/cancelSubmit`,
  `${ENTRY}/getJrsqxx`,
  `${ENTRY}/getSqxxHis`,
  '/ssapi/commbiz/lxfs/getLxfs',
  '/ssapi/ec/cet46/stuScore/getStuBasicAndScoreInfo',
];

/** Calls that change something (or send an SMS), even the ones the site makes as GET: never sent twice. */
const SIMSO_WRITES: readonly string[] = [`${VISITOR}/saveSqxx`, `${VISITOR}/sendEcyzCode`, `${VISITOR}/submitSqxx`, `${VISITOR}/cancelSubmit`];

/** Normalise a plugin's path or URL to an absolute /ssapi URL on simso, or null when not allowed. */
export function simsoUrl(input: string): string | null {
  let rest: string;
  if (/^https?:\/\//i.test(input)) {
    if (!input.startsWith(`${SIMSO_BASE}/`)) return null;
    rest = input.slice(SIMSO_BASE.length);
  } else {
    rest = input.startsWith('/') ? input : `/${input}`;
  }
  const q = rest.search(/[?#]/);
  let path = q < 0 ? rest : rest.slice(0, q);
  const query = q < 0 ? '' : rest.slice(q);
  if (query.startsWith('#')) return null;
  // No encodings, matrix params, empty or dot segments, backslashes: the path must be literal.
  if (/[%;\\]|\/\//.test(path) || path.split('/').some((seg) => seg === '.' || seg === '..')) return null;
  if (!path.startsWith('/ssapi/')) path = `/ssapi${path}`;
  if (!SIMSO_PATHS.includes(path)) return null;
  return `${SIMSO_BASE}${path}${query}`;
}

/** True for a call that must never be replayed after a session loss. */
export function simsoWrite(url: string, method: string | undefined): boolean {
  if ((method ?? 'GET').toUpperCase() !== 'GET') return true;
  return SIMSO_WRITES.includes(url.replace(SIMSO_BASE, '').split('?')[0]);
}

/**
 * What a plugin gets back: the URL it asked for (without sid / _sk) and no header that carries the
 * sid (a Location, say). The body is the service's own answer.
 */
export function scrubSimso<T extends { url: string; headers: Record<string, string>; location: string | null }>(res: T, url: string, sid: string): T {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) if (!sid || !v.includes(sid)) headers[k] = v;
  const location = res.location && sid && res.location.includes(sid) ? null : res.location;
  return { ...res, url, headers, location };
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

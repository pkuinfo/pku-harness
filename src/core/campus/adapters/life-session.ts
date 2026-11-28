/**
 * Pure rules for the three "life services" adapters (wproc shuttle booking, repair, directory),
 * pkucli docs/portal-services-api.md §3, §5, §6 (captured 2026-11-28). Unit-tested without the
 * native HTTP module.
 *
 * The rule behind all of it: a plugin only ever reads or writes the signed-in user's own data.
 * The adapters fill identity (personId, name) from the session, never from plugin input, and each
 * only accepts a short list of endpoints.
 */

/** Hosts and paths, https only (release builds block cleartext). */
export const WPROC_ORIGIN = 'https://wproc.pku.edu.cn';
export const PROCESS_ORIGIN = 'https://process.pku.edu.cn';
export const REPAIR_ORIGIN = 'https://wxsp.pku.edu.cn';
export const PORTAL_ORIGIN = 'https://portal.pku.edu.cn';

/** `http://host/…` → `https://host/…` for hosts we know serve https (the portal hands out http links). */
export function upgradeHttp(url: string, hosts: readonly string[]): string {
  const m = /^http:\/\/([^/:?#]+)(.*)$/i.exec(url);
  return m && hosts.includes(m[1].toLowerCase()) ? `https://${m[1]}${m[2]}` : url;
}

/** A redirect Location resolved against the URL that answered with it. */
export function resolveLocation(location: string, base: string): string {
  if (/^https?:\/\//i.test(location)) return location;
  const origin = /^https?:\/\/[^/]+/i.exec(base)?.[0] ?? '';
  if (location.startsWith('/')) return origin + location;
  return base.replace(/[?#].*$/, '').replace(/[^/]*$/, '') + location;
}

/** Path (no query) of `url` when it is on `origin`, else null. Relative paths count as on the origin. */
export function pathOn(url: string, origin: string): string | null {
  const abs = /^https?:\/\//i.test(url) ? url : `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
  if (!abs.startsWith(`${origin}/`)) return null;
  return abs.slice(origin.length).replace(/[?#].*$/, '');
}

export function queryOf(url: string): URLSearchParams {
  const i = url.indexOf('?');
  return new URLSearchParams(i < 0 ? '' : url.slice(i + 1).replace(/#.*$/, ''));
}

// ── wproc (新燕园班车预约) ──────────────────────────────────────────────────────────────────────

/**
 * The reservation calls the shuttle plugin may make (§3.2, §3.3). Not included: the check-in calls
 * (`get-sign-qrcode`, `sign`), which must be done on the bus.
 */
export const WPROC_PATHS = [
  '/site/reservation/get-setting',
  '/site/reservation/list-page',
  '/site/reservation/resource-info',
  '/site/reservation/resource-info-margin',
  '/site/reservation/my-list-time',
  '/site/reservation/launch',
  '/site/reservation/single-time-cancel',
] as const;

export const WPROC_LAUNCH = '/site/reservation/launch';
export const WPROC_CANCEL = '/site/reservation/single-time-cancel';
export const WPROC_MINE = '/site/reservation/my-list-time';
/** A booking or a cancel: never sent twice, even when the session turned out to be gone. */
export const isWprocWrite = (path: string) => path === WPROC_LAUNCH || path === WPROC_CANCEL;

/** The wproc path of an allowed request URL, or null. */
export function wprocPath(url: string): string | null {
  const p = pathOn(url, WPROC_ORIGIN);
  return p && (WPROC_PATHS as readonly string[]).includes(p) ? p : null;
}

type Env = { e?: unknown; m?: unknown; d?: unknown };
const envelope = (body: string): Env | null => {
  const head = body.trimStart();
  if (!head.startsWith('{')) return null;
  try {
    const j = JSON.parse(head) as unknown;
    return j && typeof j === 'object' ? (j as Env) : null;
  } catch {
    return null;
  }
};

/**
 * The wproc client's request wrapper (chunk-common `6128`, the `$appFetch` function) treats
 * e = 10042 ("log in") and 100421 ("logged out") as a lost session; a redirect to a login page or
 * HTTP 401 means the same.
 */
export function wprocSessionLost(status: number, body: string, location?: string | null): boolean {
  if (status === 401) return true;
  if (status >= 300 && status < 400) return /login|iaaa\.pku\.edu\.cn/i.test(location ?? '');
  const e = Number(envelope(body)?.e);
  return e === 10042 || e === 100421;
}

/** `my-list-time` answers `{ d: { total, data: [...] } }`. */
export function appointmentRows(body: string): Record<string, unknown>[] {
  const d = envelope(body)?.d as { data?: unknown } | undefined;
  return Array.isArray(d?.data) ? (d.data as Record<string, unknown>[]) : [];
}

/** Whether `appointmentId` is one of the user's own bookings (the rows come from their own session). */
export function ownsAppointment(rows: Record<string, unknown>[], appointmentId: string): boolean {
  return rows.some((r) => r.id != null && String(r.id) === appointmentId);
}

/** The appointment id of a cancel request body (`appointment_id=…&data_id[0]=…`). */
export function cancelAppointmentId(body: string | undefined): string | null {
  const v = new URLSearchParams(body ?? '').get('appointment_id');
  return v && /^\d{1,12}$/.test(v) ? v : null;
}

// ── repair (我要报修, wxsp.pku.edu.cn/bxsp2020) ────────────────────────────────────────────────

export const REPAIR_BASE = '/bxsp2020/ctrl/sheet';
export const REPAIR_LIST = `${REPAIR_BASE}/retrPrivateSheets.do`;
export const REPAIR_SUBMIT = `${REPAIR_BASE}/submitPersonalApply.do`;
/** Only these two. The detail call takes any sheetId and the worker calls are staff-only, so neither is reachable. */
export const REPAIR_PATHS = [REPAIR_LIST, REPAIR_SUBMIT] as const;

export const REPAIR_CONTENT_MAX = 200;

export function repairPath(url: string): string | null {
  const p = pathOn(url, REPAIR_ORIGIN);
  return p && (REPAIR_PATHS as readonly string[]).includes(p) ? p : null;
}

/**
 * A lost session on submitPersonalApply. applySheetCtrl.js judges the answer only by
 * `data.success === true` (anything else is /apply/error), so a redirect is "lost" only when it
 * points at a login page; another answer goes back to the plugin as the page would show it.
 */
export function repairSubmitLost(status: number, body: string, location?: string | null): boolean {
  if (status === 401) return true;
  if (status >= 300 && status < 400) return /login|oauth\.jsp|iaaa\.pku\.edu\.cn/i.test(location ?? '');
  const head = body.trimStart();
  return head.startsWith('<') && /iaaa\.pku\.edu\.cn|oauth\.jsp|登录/.test(head);
}

/**
 * The history call. `personId` is the signed-in user's own id, always: whatever the plugin put in
 * the query is dropped (the service would answer for any id the client sends).
 * applyHisCtrl.js (bxsp): `retrApplyHisListByPerson(personId, status)` → POST
 * /bxsp2020/ctrl/sheet/retrPrivateSheets.do?<timestamp>&personId=…&status=…
 */
export function repairListUrl(url: string, personId: string): string {
  const status = queryOf(url).get('status') || 'all';
  const q = new URLSearchParams({ personId, status });
  return `${REPAIR_ORIGIN}${REPAIR_LIST}?${q.toString()}`;
}

export type RepairForm = { cellphone: string; contactphone: string; address: string; content: string };

/** Fields a plugin may send for a new request. Anything else (applyPersonId, applyName, …) is ignored. */
export function repairFormFrom(body: string | undefined): RepairForm {
  const p = new URLSearchParams(body ?? '');
  const f = (k: string) => (p.get(k) ?? '').trim();
  return { cellphone: f('applyCellphone'), contactphone: f('applyContactphone'), address: f('applyAddress'), content: f('applyContent') };
}

/** An error text for a form the service would refuse, or null. The page needs phone, address and text. */
export function repairFormError(f: RepairForm): string | null {
  if (!/^\+?[0-9][0-9 -]{4,18}$/.test(f.cellphone)) return 'applyCellphone: a phone number is required';
  if (!f.address) return 'applyAddress: the detailed address is required';
  if (!f.content) return 'applyContent: the description is required';
  if (f.content.length > REPAIR_CONTENT_MAX) return `applyContent: at most ${REPAIR_CONTENT_MAX} characters`;
  return null;
}

/**
 * The multipart body of a new request. applySheetCtrl.js (bxsp) `submitApply`, the no-picture
 * branch, appends in this order: applyResource, applyPersonId, applyName, applyCellphone,
 * applyContactphone, applyAddress, applyContent, then `applyPicture` = `$scope.currentFile`,
 * which is `undefined` without a picture and so goes out as the text "undefined"
 * (FormData.append stringifies it). Mirrored as is. Identity comes from the session: the page
 * fills applyPersonId / applyName from the signed-in user too.
 */
export function repairMultipart(f: RepairForm, personId: string, personName: string): { name: string; value: string }[] {
  return [
    { name: 'applyResource', value: '微信' },
    { name: 'applyPersonId', value: personId },
    { name: 'applyName', value: personName },
    { name: 'applyCellphone', value: f.cellphone },
    { name: 'applyContactphone', value: f.contactphone },
    { name: 'applyAddress', value: f.address },
    { name: 'applyContent', value: f.content },
    { name: 'applyPicture', value: 'undefined' },
  ];
}

// ── directory (人员查询, portal.pku.edu.cn/publicQuery) ─────────────────────────────────────────

export const PQ_BASE = '/publicQuery/ctrl/common';
/** Search and its helpers. `showDetail.do` (staff only, contact data) is left out on purpose. */
export const DIRECTORY_PATHS = [
  `${PQ_BASE}/util/retrDeptList.do`,
  `${PQ_BASE}/personQuery/query.do`,
  `${PQ_BASE}/personQuery/getPrevResult.do`,
  `${PQ_BASE}/personQuery/getQueryRole.do`,
] as const;

export function directoryPath(url: string): string | null {
  const p = pathOn(url, PORTAL_ORIGIN);
  return p && (DIRECTORY_PATHS as readonly string[]).includes(p) ? p : null;
}

/** publicQuery sessions end as a redirect to a login page, HTTP 401, or an HTML page instead of JSON. */
export function directorySessionLost(status: number, body: string, location?: string | null): boolean {
  if (status === 401) return true;
  if (status >= 300 && status < 400) return true;
  const head = body.trimStart();
  return head.startsWith('<') && /iaaa\.pku\.edu\.cn|oauth\.jsp|登录/.test(head);
}

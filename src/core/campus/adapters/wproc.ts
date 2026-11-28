import { registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { DESKTOP_UA, followHops } from './life-http';
import { appointmentRows, cancelAppointmentId, isWprocWrite, ownsAppointment, PROCESS_ORIGIN, resolveLocation, upgradeHttp, WPROC_CANCEL, WPROC_LAUNCH, WPROC_MINE, WPROC_ORIGIN, wprocPath, wprocSessionLost } from './life-session';
import { portalHandoff } from './portal-handoff';
import { tokenFromLocation } from './portal-token';

import { t } from '@/i18n';

/**
 * 新燕园班车预约 (wproc.pku.edu.cn), pkucli docs/portal-services-api.md §3. Campus network only for
 * the sign-in: it runs through 网上办事大厅 (process.pku.edu.cn), which does not answer off campus.
 *
 * Sign-in (§3.1):
 *   1. portal hand-off appId=process → https://process.pku.edu.cn/site/login/cas-login?token=T
 *      → PHPSESSID (process)
 *   2. GET process /site/pku-seal/login?targetAppId=wproc&redirect_url=<hallView> → 302 Location
 *      …hallView?id=1&token=T2
 *   3. GET wproc /api/login/main?redirect_url=<hallView>&token=T2 → … → PHPSESSID (wproc)
 * Calls send the PHPSESSID cookie and `X-Requested-With: XMLHttpRequest`; answers are
 * `{ e, m, d }` (e != 0 = error m). Only the shuttle reservation calls are reachable
 * (life-session.ts WPROC_PATHS); everything is scoped to the session's own user by the service.
 */

const SESSION = 'wproc';
const HOSTS = ['wproc.pku.edu.cn', 'process.pku.edu.cn'] as const;
const HALL = `${WPROC_ORIGIN}/v2/reserve/hallView?id=1`;
const HEADERS = { 'user-agent': DESKTOP_UA, 'accept-language': 'zh-CN,zh;q=0.9' };
const API_HEADERS = { ...HEADERS, accept: 'application/json, text/plain, */*', 'x-requested-with': 'XMLHttpRequest', referer: HALL };
const CAMPUS_ONLY = { host: 'process.pku.edu.cn', service: 'wproc' } as const;
/** The page locks the launch button for 5 s after each launch (chunk-181af70a, `countdown`). */
const LAUNCH_GAP_MS = 5_000;

let signingIn: Promise<void> | null = null;
let lastLaunch = 0;

async function login() {
  const { location } = await portalHandoff(SESSION, 'process', 'wproc');
  // 1. process.pku.edu.cn/site/login/cas-login?token=T → PHPSESSID (process). Campus network only.
  const cas = await followHops(SESSION, { url: location, headers: HEADERS }, HOSTS, { campusOnly: CAMPUS_ONLY });
  if (cas.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('wproc'), status: cas.status }));
  // 2. Ask process for a hand-off to wproc.
  const seal = await followHops(
    SESSION,
    { url: `${PROCESS_ORIGIN}/site/pku-seal/login?targetAppId=wproc&redirect_url=${encodeURIComponent(HALL)}`, headers: HEADERS },
    [],
    { campusOnly: CAMPUS_ONLY },
  );
  const next = seal.location ? upgradeHttp(resolveLocation(seal.location, `${PROCESS_ORIGIN}/`), HOSTS) : null;
  const token2 = tokenFromLocation(next);
  if (!next || !token2) {
    if (__DEV__) console.log('[wproc] pku-seal/login →', seal.status, seal.location?.split('?')[0]);
    throw new Error(t('app.campus.errors.noCredential', { service: serviceName('wproc') }));
  }
  // 3. wproc turns the second token into its own session.
  const main = await followHops(
    SESSION,
    { url: `${WPROC_ORIGIN}/api/login/main?redirect_url=${encodeURIComponent(HALL)}&token=${encodeURIComponent(token2)}`, headers: HEADERS },
    HOSTS,
  );
  if (main.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('wproc'), status: main.status }));
  if (!cookieValue(SESSION, `${WPROC_ORIGIN}/`, 'PHPSESSID')) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('wproc') }));
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

const send = (req: RequestOptions) => campusFetch(SESSION, { ...req, followRedirects: false, headers: { ...API_HEADERS, ...req.headers } });

/** The user's own bookings (pages of 50, up to 5), for the cancel guard. */
async function ownBookings(): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let p = 1; p <= 5; p++) {
    const res = await send({ url: `${WPROC_ORIGIN}${WPROC_MINE}?p=${p}&page_size=50&status=&sort_time=true&sort=&date_sta=&date_end=` });
    if (wprocSessionLost(res.status, res.body, res.location)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('wproc') }));
    const page = appointmentRows(res.body);
    rows.push(...page);
    if (page.length < 50) break;
  }
  return rows;
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const path = wprocPath(req.url);
  if (!path) throw new Error('wproc 服务只开放班车预约的查询、预约和取消接口');
  const url = `${WPROC_ORIGIN}${req.url.replace(/^https?:\/\/[^/]+/i, '').replace(/^(?!\/)/, '/')}`;
  if (signingIn) await signingIn;
  // Persisted cookies are tried first after launch; no cookie at all signs in right away.
  if (!cookieValue(SESSION, `${WPROC_ORIGIN}/`, 'PHPSESSID')) await signIn();

  if (path === WPROC_LAUNCH) {
    if (Date.now() - lastLaunch < LAUNCH_GAP_MS) throw new Error('预约太频繁了，请 5 秒后再试');
  }
  if (path === WPROC_CANCEL) {
    // The service decides who may cancel what; ask only for bookings the user can see in their own list.
    const id = cancelAppointmentId(req.body);
    if (!id) throw new Error('取消预约需要 appointment_id');
    if (!ownsAppointment(await ownBookings(), id)) throw new Error('这条预约不在你的预约记录里');
  }

  const res = await send({ ...req, url });
  if (wprocSessionLost(res.status, res.body, res.location)) {
    await resetSession(SESSION);
    // A booking or cancel is never sent twice: the user (or the agent, after asking) tries again.
    if (retried || isWprocWrite(path)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('wproc') }));
    await signIn();
    return request(req, true);
  }
  if (path === WPROC_LAUNCH) lastLaunch = Date.now();
  return res;
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    lastLaunch = 0;
    await resetSession(SESSION);
  },
});


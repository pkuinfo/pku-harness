import { registerCampusService, serviceName } from '../account';
import { campusFetch, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { portalHandoff } from './portal-handoff';
import { pageFromLocation, parseLogin, scrubSimso, SIMSO_BASE, SIMSO_ENTRY_PORTLET, SIMSO_PORTLET, simsoSessionLost, simsoUrl, simsoWrite, withSession } from './simso-session';

import { t } from '@/i18n';

/**
 * 学生信息服务 simso.pku.edu.cn: 学生预约访客, 学生出入校, 考试中心成绩 (CET). pkucli
 * docs/portal-services-api.md §2.
 *
 * Sign-in: portal hand-off (appSysRedir.do?appId=simso-biz&p1=sadEpiVisitorAppt) → Location
 * `/pages/index.html?page=<page>.html&token=<T>` → GET /ssapi/simsoLogin?token=T&page=… (header
 * X-Requested-With: XMLHttpRequest) → `{ success, sid, xh }` + `SESSION` cookie (Path=/ssapi).
 * The token is single use and expires in about 8 minutes, so it is redeemed at once. Every later
 * call is /ssapi/<path>?sid=&_sk=<xh> (same as the site's axios interceptor, bundle
 * ssapitrpt.*.js). `sid` and `xh` stay in memory here; plugins send plain paths and never see them:
 * only the plugins' own paths are reachable (simso-session.ts SIMSO_PATHS), and answers carry the
 * URL without sid / _sk. errorCode 2/3/5 or HTTP 401 signs in once more and repeats a read; a write
 * (any POST, and the GETs that save, submit, cancel or send an SMS) is never sent twice.
 *
 * Second factor (visitor submit): the site asks per application (`sendEcyzCode` → type byz | opt |
 * sms | wx). That is a plugin-level protocol, not a login: the plugin takes the code from the
 * `otp` ability (IAAA 手机令牌 held by the authenticator, src/core/campus/otp.ts) when type is
 * `opt`, and otherwise hands the question back to the agent to ask the user for the SMS/WeChat
 * code, then calls submitVisitor with it. The adapter therefore needs no verify prompt: the code is
 * bound to one application and one request, not to the session.
 */

const SESSION = 'simso';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', 'x-requested-with': 'XMLHttpRequest', origin: SIMSO_BASE, referer: `${SIMSO_BASE}/pages/index.html` };

let auth: { sid: string; xh: string } | null = null;
let signingIn: Promise<void> | null = null;

async function login() {
  auth = null;
  const { token, location } = await portalHandoff(SESSION, 'simso-biz', 'simso', { p1: SIMSO_PORTLET });
  const res = await campusFetch(SESSION, {
    url: `${SIMSO_BASE}/ssapi/simsoLogin?token=${encodeURIComponent(token)}&page=${encodeURIComponent(pageFromLocation(location))}`,
    followRedirects: false,
    headers: { ...HEADERS, accept: 'application/json, text/plain, */*' },
  });
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('simso'), status: res.status }));
  const parsed = parseLogin(res.body);
  if (!parsed) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('simso') }));
  auth = parsed;
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const url = simsoUrl(req.url);
  if (!url) throw new Error('simso 服务只接受 simso.pku.edu.cn/ssapi 下的业务路径');
  if (signingIn) await signingIn;
  // After a launch the persisted cookie may still be good, but sid lives in memory: sign in.
  if (!auth) await signIn();
  const { sid, xh } = auth!;
  const res = await campusFetch(SESSION, {
    ...req,
    url: withSession(url, sid, xh),
    followRedirects: false,
    headers: { ...HEADERS, accept: 'application/json, text/plain, */*', ...req.headers },
  });
  if (simsoSessionLost(res.status, res.body)) {
    auth = null;
    await resetSession(SESSION);
    // A write is never sent twice: the user (or the agent, after asking) runs it again.
    if (retried || simsoWrite(url, req.method)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('simso') }));
    await signIn();
    return request(req, true);
  }
  return scrubSimso(res, url, sid);
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    auth = null;
    await resetSession(SESSION);
    await resetSession('simso-open');
  },
  /** A signed-in simso page for the 出入校 forms (they need file uploads): `…/pages/index.html?page=…&token=<T>`. */
  async handoff() {
    // Own jar: portalHandoff resets the jar it signs in with, which would drop the API session.
    const { location } = await portalHandoff('simso-open', 'simso-biz', 'simso', { p1: SIMSO_ENTRY_PORTLET });
    return location;
  },
});

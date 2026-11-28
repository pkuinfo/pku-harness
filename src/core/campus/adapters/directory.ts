import { registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { DESKTOP_UA, followHops } from './life-http';
import { directoryPath, directorySessionLost, PORTAL_ORIGIN } from './life-session';
import { portalHandoff } from './portal-handoff';

import { t } from '@/i18n';

/**
 * 人员查询 (portal.pku.edu.cn/publicQuery), pkucli docs/portal-services-api.md §6.1.
 *
 * Sign-in: portal hand-off appId=portalPublicQuery&p1=personQuery →
 * /publicQuery/ssoLogin.do?moduleID=…&token=T → 302 + JSESSIONID. Reachable off campus.
 * A student's search answers name, unit and category only (the detail page, showDetail.do, is
 * staff-only and not exposed here). Search is a read: POST JSON, no change to anything.
 */

const SESSION = 'directory';
const HOSTS = ['portal.pku.edu.cn'] as const;
const HEADERS = { 'user-agent': DESKTOP_UA, 'accept-language': 'zh-CN,zh;q=0.9', accept: 'application/json, text/plain, */*', origin: PORTAL_ORIGIN, referer: `${PORTAL_ORIGIN}/publicQuery/` };

let signingIn: Promise<void> | null = null;

async function login() {
  const { location } = await portalHandoff(SESSION, 'portalPublicQuery', 'directory', { p1: 'personQuery' });
  const res = await followHops(SESSION, { url: location, headers: { ...HEADERS, accept: 'text/html,*/*' } }, HOSTS);
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('directory'), status: res.status }));
  if (!cookieValue(SESSION, `${PORTAL_ORIGIN}/publicQuery/`, 'JSESSIONID')) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('directory') }));
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const path = directoryPath(req.url);
  if (!path) throw new Error('directory 服务只开放人员查询（按姓名或单位搜索）');
  if (signingIn) await signingIn;
  if (!cookieValue(SESSION, `${PORTAL_ORIGIN}/publicQuery/`, 'JSESSIONID')) await signIn();
  const url = `${PORTAL_ORIGIN}${req.url.replace(/^https?:\/\/[^/]+/i, '').replace(/^(?!\/)/, '/')}`;
  const res = await campusFetch(SESSION, { ...req, url, followRedirects: false, headers: { ...HEADERS, ...req.headers } });
  if (directorySessionLost(res.status, res.body, res.location)) {
    if (retried) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('directory') }));
    await resetSession(SESSION);
    await signIn();
    return request(req, true);
  }
  return res;
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    await resetSession(SESSION);
  },
});

import { campusAccount, credentials, refreshProfile, registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { DESKTOP_UA, followHops } from './life-http';
import { directorySessionLost, REPAIR_LIST, REPAIR_ORIGIN, REPAIR_SUBMIT, repairFormError, repairFormFrom, repairListUrl, repairMultipart, repairPath, repairSubmitLost } from './life-session';
import { portalHandoff } from './portal-handoff';

import { t } from '@/i18n';

/**
 * 我要报修 (wxsp.pku.edu.cn/bxsp2020, 校园环境与后勤报修平台), pkucli docs/portal-services-api.md §5.
 *
 * Sign-in: portal hand-off appId=bxsp → http://wxsp.pku.edu.cn/bxsp2020/ssoLogin.do?appID=hq_bxsp&token=T
 * (the portal hands out http; the host answers 307 to https, so we go straight to https) →
 * 302 /bxsp2020/ctrl/index.jsp;jsessionid=… + JSESSIONID. Reachable off campus.
 *
 * Only two calls are reachable (life-session.ts REPAIR_PATHS): the user's request history and a
 * new request. SECURITY: the history call takes a client-sent `personId` and answers for any id, so
 * the adapter always writes the signed-in user's own id into it and ignores the plugin's; a new
 * request gets applyPersonId / applyName from the session as well. The request detail call
 * (getSheetInfoBySheetId, any sheetId) and the staff calls are not exposed.
 */

const SESSION = 'repair';
const HOSTS = ['wxsp.pku.edu.cn'] as const;
const HEADERS = { 'user-agent': DESKTOP_UA, 'accept-language': 'zh-CN,zh;q=0.9', accept: 'application/json, text/plain, */*', origin: REPAIR_ORIGIN, referer: `${REPAIR_ORIGIN}/bxsp2020/` };

let signingIn: Promise<void> | null = null;

async function login() {
  const { location } = await portalHandoff(SESSION, 'bxsp', 'repair');
  const res = await followHops(SESSION, { url: location, headers: { ...HEADERS, accept: 'text/html,*/*' } }, HOSTS);
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('repair'), status: res.status }));
  if (!cookieValue(SESSION, `${REPAIR_ORIGIN}/bxsp2020/`, 'JSESSIONID')) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('repair') }));
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** The signed-in user's own id and name: what the page itself puts into a request. */
async function identity() {
  const { username } = await credentials();
  let name = campusAccount.get().name;
  if (!name) {
    await refreshProfile().catch(() => {});
    name = campusAccount.get().name;
  }
  return { personId: username, name: name || username };
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const path = repairPath(req.url);
  if (!path) throw new Error('repair 服务只开放「我的报修记录」和「提交报修」');
  if (signingIn) await signingIn;
  if (!cookieValue(SESSION, `${REPAIR_ORIGIN}/bxsp2020/`, 'JSESSIONID')) await signIn();

  const { personId, name } = await identity();
  let out: RequestOptions;
  if (path === REPAIR_LIST) {
    // personId is ours, never the plugin's.
    out = { url: repairListUrl(req.url, personId), method: 'POST', contentType: 'application/json; charset=UTF-8' };
  } else {
    const form = repairFormFrom(req.body);
    const bad = repairFormError(form);
    if (bad) throw new Error(bad);
    out = { url: `${REPAIR_ORIGIN}${REPAIR_SUBMIT}`, method: 'POST', multipart: { fields: repairMultipart(form, personId, name), files: [] } };
  }

  const res = await campusFetch(SESSION, { ...out, followRedirects: false, headers: { ...HEADERS, ...req.headers } });
  const submit = path === REPAIR_SUBMIT;
  if (submit ? repairSubmitLost(res.status, res.body, res.location) : directorySessionLost(res.status, res.body, res.location)) {
    await resetSession(SESSION);
    // A new request is never filed twice: the user (or the agent, after asking) submits again.
    if (retried || submit) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('repair') }));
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

import { credentials, registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type RequestOptions } from '../http';
import { iaaaSignIn, type IaaaApp } from '../iaaa';

import { ACCESS_COOKIE, apiUrl, challengeCookie, DISK_ORIGIN, hasTokens, LOGIN_ENTRY, loginChallenge, REFRESH_COOKIE, REFRESH_URL, refreshOk, resolveUrl, signinCallbackUrl } from './disk-auth';

import CampusHttpModule from '../../../../modules/campus-http';
import { t } from '@/i18n';

/**
 * 北大网盘 (disk.pku.edu.cn, Eisoo AnyShare 7). pkucli crates/disk/src/login.rs + api.rs. The web
 * client signs in through OAuth2 (Ory Hydra) with a PkuAuth module that hands off to IAAA:
 *   1. GET /anyshare/oauth2/login?redirect=/anyshare/ → … → /oauth2/signin?login_challenge=C
 *      (redirect must be a path: otherwise the callback 400s "state验证失败")
 *   2. put C into a `login_challenge` cookie, as the page's “统一认证登录” button does
 *   3. IAAA app `anyshare`, redirect https://disk.pku.edu.cn/oauth2/signin
 *   4. GET /oauth2/signin?_rand&token=<iaaa token>: Hydra login/consent → /anyshare/oauth2/login/callback
 *      sets client.oauth2_token, client.oauth2_refresh_token and id_token
 * Plugins call paths under /api/efast/v1/…; the access token is sent as `Authorization: Bearer`
 * and never leaves the adapter. It lasts 1 h: on 401 GET /anyshare/oauth2/login/refreshToken?isforced=true
 * rotates the cookies; if that fails, one full sign-in.
 */

const SESSION = 'disk';
const DISK_APP: IaaaApp = { appId: 'anyshare', redirectUrl: `${DISK_ORIGIN}/oauth2/signin` };
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9' };
const MAX_HOPS = 15;

let signingIn: Promise<void> | null = null;

const readCookie = (name: string) => cookieValue(SESSION, `${DISK_ORIGIN}/api/efast/v1/`, name) ?? cookieValue(SESSION, `${DISK_ORIGIN}/anyshare/`, name);

/** Follow redirects hop by hop so every Set-Cookie lands in the same jar; returns the last response and its URL. */
async function follow(start: string) {
  let url = start;
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const res = await campusFetch(SESSION, { url, followRedirects: false, headers: HEADERS });
    if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('disk'), status: res.status }));
    if (!(res.status >= 300 && res.status < 400 && res.location)) return { res, url };
    url = resolveUrl(res.location, url);
    if (__DEV__) console.log('[disk] →', res.status, url.split('?')[0]);
  }
  throw new Error(t('app.campus.errors.rejected', { service: serviceName('disk') }));
}

async function login() {
  const { username, password } = await credentials();
  await resetSession(SESSION);
  const entry = await follow(LOGIN_ENTRY);
  const challenge = loginChallenge(entry.url);
  if (!challenge) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('disk') }));
  CampusHttpModule?.importCookies(SESSION, [challengeCookie(challenge)]);
  const token = await iaaaSignIn(DISK_APP, username, password, serviceName('disk'));
  await follow(signinCallbackUrl(token));
  if (!hasTokens(readCookie(ACCESS_COOKIE), readCookie(REFRESH_COOKIE))) throw new Error(t('app.campus.errors.rejected', { service: serviceName('disk') }));
}

/** One sign-in at a time; concurrent requests wait for it. */
function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** Rotates all three token cookies (the old refresh token dies, the jar is persisted by campusFetch). */
async function refresh() {
  try {
    const res = await campusFetch(SESSION, { url: REFRESH_URL, headers: { ...HEADERS, accept: 'application/json' } });
    return refreshOk(res.status, res.body) && Boolean(readCookie(ACCESS_COOKIE));
  } catch {
    return false;
  }
}

async function call(url: string, req: RequestOptions, access: string) {
  return campusFetch(SESSION, {
    ...req,
    url,
    followRedirects: false,
    headers: { ...HEADERS, accept: 'application/json', ...req.headers, authorization: `Bearer ${access}` },
  });
}

async function request(req: RequestOptions): Promise<CampusResponse> {
  const url = apiUrl(req.url);
  if (!url) throw new Error('disk 服务只接受 disk.pku.edu.cn/api/efast/v1/ 下的地址');
  if (signingIn) await signingIn;
  let access = readCookie(ACCESS_COOKIE);
  if (!access) {
    await signIn();
    access = readCookie(ACCESS_COOKIE);
  }
  if (!access) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('disk') }));
  let res = await call(url, req, access);
  if (res.status === 401) {
    if (!(await refresh())) await signIn();
    access = readCookie(ACCESS_COOKIE);
    if (!access) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('disk') }));
    res = await call(url, req, access);
    if (res.status === 401) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('disk') }));
  }
  return res;
}

registerCampusService('disk', {
  request: (req) => request(req),
  async reset() {
    await resetSession(SESSION);
  },
});

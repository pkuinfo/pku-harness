import { credentials, registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, form, FORM, resetSession, type CampusResponse, type RequestOptions } from '../http';
import { iaaaSignIn, type IaaaApp } from '../iaaa';

import { epeOrderPin, epeSignHeaders, parsePairs, submitClick, withOrderPin, type SignValue } from './epe-sign';

import { secrets } from '@/core/store/secrets';
import { t } from '@/i18n';

/**
 * 智慧场馆 (epe.pku.edu.cn/venue-server, sports venues; vendor 创高智联). pkucli
 * docs/portal-apps-api.md §3 (captured 2026-11-28).
 *
 * Sign-in (direct IAAA, §3.1):
 *   1. IAAA app `ty`, redirect https://epe.pku.edu.cn/ggtypt/dologin
 *   2. GET /ggtypt/dologin?_rand&token → cookie sso_pku_token
 *   3. POST /venue-server/api/login, header sso-token → data.token.access_token
 *   4. POST /venue-server/roleLogin roleid=3 (学生) → data.token.access_token with the role
 *   5. Every call sends `cgAuthorization: <token>` (kept in memory + SecureStore).
 * Every call is signed (§3.2, epe-sign.ts); GETs get nocache=<timestamp> first. Plugins send
 * paths after /venue-server (or full URLs under it); the access token is scrubbed from answers.
 * Booking (pkucli docs/portal-services-api.md §1) needs a click captcha, which we never solve:
 * the user taps it in the app (host ability captcha.clickWord). An order/submit body with an empty
 * `orderPin` gets the site's pin filled in here (epe-sign.ts epeOrderPin), before signing.
 */

const SESSION = 'epe';
const ORIGIN = 'https://epe.pku.edu.cn';
const BASE = `${ORIGIN}/venue-server`;
const EPE_APP: IaaaApp = { appId: 'ty', redirectUrl: `${ORIGIN}/ggtypt/dologin` };
const TOKEN_SECRET = 'campus.epe.token' as const;
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', accept: 'application/json, text/plain, */*', origin: ORIGIN, referer: `${ORIGIN}/venue/` };

let token: string | null = null;
let loaded = false;
let signingIn: Promise<string> | null = null;

type Envelope = { code?: number | string; message?: string; msg?: string; data?: unknown };

const envelope = (body: string): Envelope | null => {
  try {
    const j = JSON.parse(body) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Envelope) : null;
  } catch {
    return null;
  }
};

/** HTTP 401, or a non-200 code whose message says the login/token is gone. */
function lost(res: CampusResponse) {
  if (res.status === 401) return true;
  const env = envelope(res.body);
  if (!env || env.code == null || Number(env.code) === 200) return false;
  if (Number(env.code) === 401) return true;
  return /过期|失效|未登录|重新登录|登录超时|token|unauthori/i.test(`${env.message ?? ''}${env.msg ?? ''}`);
}

/** Path after /venue-server, query pairs, and the URL without its query. */
function split(url: string) {
  const q = url.indexOf('?');
  const bare = q < 0 ? url : url.slice(0, q);
  return { bare, path: bare.slice(BASE.length) || '/', query: q < 0 ? {} : parsePairs(url.slice(q + 1)) };
}

/** One signed call (§3.2). GET: nocache=<ts> joins the query; form bodies are signed by their pairs. */
async function signedFetch(req: RequestOptions, auth: Record<string, string>): Promise<CampusResponse> {
  const ts = Date.now();
  const method = req.method ?? 'GET';
  const { bare, path, query } = split(req.url);
  let url = req.url;
  let params: Record<string, SignValue> = {};
  if (method === 'GET') {
    params = { ...query, nocache: String(ts) };
    url = `${bare}?${form(params as Record<string, string>)}`;
  } else {
    params = { ...query };
    const type = (req.contentType ?? '').toLowerCase();
    if (req.body && (type.includes('x-www-form-urlencoded') || !type)) params = { ...params, ...parsePairs(req.body) };
    // JSON bodies: the site's axios signs the data object's top-level keys the same way (objects skipped).
    else if (req.body && type.includes('json')) {
      try {
        const j = JSON.parse(req.body) as unknown;
        if (j && typeof j === 'object' && !Array.isArray(j)) params = { ...params, ...(j as Record<string, SignValue>) };
      } catch {
        // not JSON after all: sign the query only
      }
    }
  }
  return campusFetch(SESSION, {
    ...req,
    url,
    method,
    followRedirects: false,
    headers: { ...HEADERS, ...req.headers, ...auth, ...epeSignHeaders(ts, path, params) },
  });
}

function accessToken(res: CampusResponse, step: string) {
  const env = envelope(res.body);
  const data = env?.data as { token?: { access_token?: unknown } } | undefined;
  const value = data?.token?.access_token;
  if (res.status >= 400 || Number(env?.code) !== 200 || typeof value !== 'string' || !value) {
    if (__DEV__) console.log('[epe]', step, res.status, env?.code, env?.message);
    throw new Error(t('app.campus.errors.noCredential', { service: serviceName('epe') }));
  }
  return value;
}

async function login(): Promise<string> {
  const { username, password } = await credentials();
  const iaaaToken = await iaaaSignIn(EPE_APP, username, password, serviceName('epe'));
  await resetSession(SESSION);
  token = null;
  // dologin plants sso_pku_token; follow its redirects on epe itself in case it sets it later.
  let url = `${EPE_APP.redirectUrl}?_rand=${Math.random()}&token=${encodeURIComponent(iaaaToken)}`;
  for (let hop = 0; hop < 5; hop++) {
    const res = await campusFetch(SESSION, { url, followRedirects: false, headers: { ...HEADERS, accept: 'text/html,*/*' } });
    if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('epe'), status: res.status }));
    if (cookieValue(SESSION, `${ORIGIN}/`, 'sso_pku_token') || !(res.status >= 300 && res.status < 400 && res.location)) break;
    const next = /^https?:\/\//i.test(res.location) ? res.location : `${ORIGIN}${res.location.startsWith('/') ? '' : '/'}${res.location}`;
    if (!next.startsWith(`${ORIGIN}/`)) break;
    url = next;
  }
  const sso = cookieValue(SESSION, `${ORIGIN}/`, 'sso_pku_token');
  if (!sso) throw new Error(t('app.campus.errors.rejected', { service: serviceName('epe') }));
  const first = accessToken(await signedFetch({ url: `${BASE}/api/login`, method: 'POST' }, { 'sso-token': sso }), 'api/login');
  const role = accessToken(
    await signedFetch({ url: `${BASE}/roleLogin`, method: 'POST', contentType: FORM, body: form({ roleid: '3' }) }, { cgAuthorization: first }),
    'roleLogin',
  );
  token = role;
  await secrets.set(TOKEN_SECRET, role).catch(() => {});
  return role;
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

async function currentToken() {
  if (signingIn) return signingIn;
  if (!loaded) {
    loaded = true;
    token = (await secrets.get(TOKEN_SECRET).catch(() => null)) ?? null;
  }
  return token ?? signIn();
}

/** Remove every credential from an answer: the access token itself and token fields that carry it. */
function scrub(body: string, secretsToHide: string[]) {
  let out = body;
  for (const s of secretsToHide) if (s) out = out.split(s).join('');
  const env = envelope(out);
  const data = env?.data as { token?: unknown } | undefined;
  if (env && data && typeof data === 'object' && data.token && typeof data.token === 'object') {
    delete data.token;
    out = JSON.stringify(env);
  }
  return out;
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const url = req.url.startsWith('http') ? req.url : `${BASE}${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  if (!url.startsWith(`${BASE}/`)) throw new Error('epe 服务只接受 epe.pku.edu.cn/venue-server 的地址');
  const auth = await currentToken();
  const body = (req.method ?? 'GET') === 'POST' ? withOrderPin(split(url).path, req.body, () => {
    const { x, y } = submitClick();
    return epeOrderPin(x, y);
  }) : req.body;
  const res = await signedFetch({ ...req, url, body }, { cgAuthorization: auth });
  if (lost(res) && !retried) {
    token = null;
    await secrets.delete(TOKEN_SECRET).catch(() => {});
    await signIn();
    return request(req, true);
  }
  if (lost(res)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('epe') }));
  const sso = cookieValue(SESSION, `${ORIGIN}/`, 'sso_pku_token') ?? '';
  return { ...res, body: scrub(res.body, [auth, sso]) };
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    token = null;
    loaded = true;
    await secrets.delete(TOKEN_SECRET).catch(() => {});
    await resetSession(SESSION);
  },
});

import { registerCampusService, serviceName } from '../account';
import { campusFetch, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { portalHandoff } from './portal-handoff';
import { captureCsrf, needsCsrf, zhixueSessionLost } from './zhixue-session';

import { t } from '@/i18n';

/**
 * 小北智学 (zx.pku.edu.cn, AI course tutors). pkucli docs/portal-apps-api.md §2 (2026-11-28).
 *
 * Sign-in: portal hand-off (appId aiassistant) → Location /validate?token=T →
 * GET /api/validate?token=T → session cookie in this service's jar.
 * Every call sends `X-Server-Identifier: aiassistant`; POST/PUT/DELETE also send `X-CSRF-Token`,
 * the last `x-csrf-token` response header seen (kept in memory; after a launch, GET
 * /api/get_models first to get one). HTTP 401 or error_code 1003 = signed out → sign in once more.
 * `POST /api/chat` answers text/event-stream; the native client buffers it, so the plugin gets
 * the whole stream as the body. Answers take long, so chat gets up to 120 s.
 */

const SESSION = 'zhixue';
const BASE = 'https://zx.pku.edu.cn';
const APP_ID = 'aiassistant';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', 'x-server-identifier': APP_ID, origin: BASE, referer: `${BASE}/` };
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_TIMEOUT_MS = 120_000;

let csrf: string | null = null;
let signingIn: Promise<void> | null = null;

async function zxFetch(req: RequestOptions): Promise<CampusResponse> {
  const write = needsCsrf(req.method);
  const res = await campusFetch(SESSION, {
    ...req,
    followRedirects: false,
    headers: { ...HEADERS, accept: 'application/json, text/plain, */*', ...req.headers, ...(write && csrf ? { 'x-csrf-token': csrf } : {}) },
  });
  csrf = captureCsrf(res.headers, csrf);
  return res;
}

async function login() {
  csrf = null;
  const { token } = await portalHandoff(SESSION, APP_ID, 'zhixue');
  const res = await zxFetch({ url: `${BASE}/api/validate?token=${encodeURIComponent(token)}` });
  if (res.status >= 400 || zhixueSessionLost(res.status, res.body)) {
    throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('zhixue'), status: res.status }));
  }
  // Make sure a CSRF token is in hand for the first write.
  if (!csrf) await zxFetch({ url: `${BASE}/api/get_models` });
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

/** SSE answers: honour the plugin's timeout up to 120 s (default 120 s), others the usual 20 s. */
function timeoutFor(req: RequestOptions) {
  const sse = Object.entries(req.headers ?? {}).some(([k, v]) => k.toLowerCase() === 'accept' && v.includes('text/event-stream'));
  const asked = req.timeoutMs ?? (sse ? MAX_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  return Math.min(Math.max(asked, 1_000), MAX_TIMEOUT_MS);
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  const url = req.url.startsWith('http') ? req.url : `${BASE}${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  if (!url.startsWith(`${BASE}/`)) throw new Error('zhixue 服务只接受 zx.pku.edu.cn 的地址');
  if (signingIn) await signingIn;
  if (needsCsrf(req.method) && !csrf && !retried) {
    // After a launch: persisted cookies may still be good; a GET hands us the CSRF token.
    const probe = await zxFetch({ url: `${BASE}/api/get_models` });
    if (zhixueSessionLost(probe.status, probe.body)) await signIn();
  }
  const res = await zxFetch({ ...req, url, timeoutMs: timeoutFor(req) });
  const lost = zhixueSessionLost(res.status, res.body);
  if (lost && !retried) {
    await signIn();
    return request(req, true);
  }
  if (lost) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('zhixue') }));
  return res;
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    csrf = null;
    await resetSession(SESSION);
  },
});

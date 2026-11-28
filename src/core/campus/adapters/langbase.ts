import { registerCampusService, serviceName } from '../account';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { portalHandoff } from './portal-handoff';

import { t } from '@/i18n';

/**
 * 饭小北 (rec.pku.edu.cn, canteen menus) and 小北 (xb.pku.edu.cn, campus Q&A): one Nuxt platform
 * ("langbase") with two deployments. pkucli docs/portal-apps-api.md §1 (captured 2026-11-28).
 *
 * Sign-in: portal hand-off (appId recpku / xiaobei) → POST https://<host>/_api/public/iaaa/finish
 * {"token":T} → Set-Cookie <name>_auth_token (JWT, 3 days) lands in this service's jar. Every
 * /_api/* call accepts that cookie or `Authorization: Bearer <JWT>`; we send both. A
 * 401 {"code":"INVALID_TOKEN"} signs in once more. The finish response (with the refresh token)
 * never reaches a plugin: plugins only send paths on the service's own host.
 */

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

type Deployment = { id: 'rec' | 'xiaobei'; base: string; appId: string; cookie: string };

const DEPLOYMENTS: Deployment[] = [
  { id: 'rec', base: 'https://rec.pku.edu.cn', appId: 'recpku', cookie: 'fanxb_auth_token' },
  { id: 'xiaobei', base: 'https://xb.pku.edu.cn', appId: 'xiaobei', cookie: 'xiaobei_auth_token' },
];

function register(d: Deployment) {
  const headers = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', origin: d.base, referer: `${d.base}/` };
  const jwt = () => cookieValue(d.id, `${d.base}/`, d.cookie);
  let signingIn: Promise<void> | null = null;

  async function login() {
    const { token } = await portalHandoff(d.id, d.appId, d.id);
    const res = await campusFetch(d.id, {
      url: `${d.base}/_api/public/iaaa/finish`,
      method: 'POST',
      contentType: 'application/json',
      body: JSON.stringify({ token }),
      followRedirects: false,
      headers: { ...headers, accept: 'application/json' },
    });
    if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName(d.id), status: res.status }));
    if (!jwt()) throw new Error(t('app.campus.errors.noCredential', { service: serviceName(d.id) }));
  }

  function signIn() {
    signingIn ??= login().finally(() => {
      signingIn = null;
    });
    return signingIn;
  }

  const lost = (res: CampusResponse) => res.status === 401 || /"code"\s*:\s*"INVALID_TOKEN"/.test(res.body);

  async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
    const url = req.url.startsWith('http') ? req.url : `${d.base}${req.url.startsWith('/') ? '' : '/'}${req.url}`;
    if (!url.startsWith(`${d.base}/`)) throw new Error(`${d.id} 服务只接受 ${d.base.slice(8)} 的地址`);
    if (signingIn) await signingIn;
    // Persisted cookie first after launch; none yet → sign in.
    if (!jwt()) await signIn();
    const bearer = jwt();
    const res = await campusFetch(d.id, {
      ...req,
      url,
      followRedirects: false,
      headers: { ...headers, accept: 'application/json, text/plain, */*', ...req.headers, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
    });
    if (lost(res) && !retried) {
      await resetSession(d.id);
      await signIn();
      return request(req, true);
    }
    if (lost(res)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName(d.id) }));
    return res;
  }

  registerCampusService(d.id, {
    request: (req) => request(req),
    async reset() {
      await resetSession(d.id);
    },
  });
}

DEPLOYMENTS.forEach(register);

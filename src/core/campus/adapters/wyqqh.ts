import { registerCampusService, serviceName } from '../account';
import { APP_HEADERS, campusFetch, resetSession, type CampusResponse, type RequestOptions } from '../http';

import { upgradeHttp } from './life-session';
import { portalHandoff } from './portal-handoff';
import { stripHandoff, wyqqhSessionLost, wyqqhUrl } from './wyqqh-session';

import { t } from '@/i18n';

/**
 * 畅行清华 (wyqqh.pku.edu.cn): whether PKU shares the student's name and ID number with Tsinghua so
 * the ID card opens Tsinghua's gates. pkucli docs/portal-apps-api.md §4 (an HTML consent page).
 *
 * READ-ONLY on purpose: this adapter only issues GET. Changing the consent (同意 / 不同意) is a
 * decision about sharing an ID number with another university, which the user makes on the page
 * itself (the plugin opens it in the browser), never through the agent.
 *
 * Sign-in: portal hand-off (appId wyqqh) → GET the callback URL with its single-use token, following
 * redirects → JSESSIONID in this service's jar. The landing page URL (token removed) is where the
 * path "/" goes afterwards. The callback path was not captured (docs §4 only describes the page),
 * so the first live run has to confirm that following the Location lands on the consent page.
 */

const SESSION = 'wyqqh';
/** The portal may hand out an http callback; release builds (and openSignedIn) only allow https. */
const HOSTS = ['wyqqh.pku.edu.cn'] as const;
let landing: string | null = null;
let signingIn: Promise<CampusResponse> | null = null;

async function login(): Promise<CampusResponse> {
  landing = null;
  const { location } = await portalHandoff(SESSION, 'wyqqh', 'wyqqh');
  const res = await campusFetch(SESSION, { url: upgradeHttp(location, HOSTS), followRedirects: true, headers: APP_HEADERS });
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('wyqqh'), status: res.status }));
  if (wyqqhSessionLost(res.status, res.url, res.body)) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('wyqqh') }));
  landing = stripHandoff(res.url);
  return res;
}

function signIn() {
  signingIn ??= login().finally(() => {
    signingIn = null;
  });
  return signingIn;
}

async function request(req: RequestOptions, retried = false): Promise<CampusResponse> {
  if (req.method && req.method.toUpperCase() !== 'GET') throw new Error('畅行清华只读：授权状态请在网页上修改');
  if (signingIn) await signingIn;
  const fresh = landing ? null : await signIn();
  const url = wyqqhUrl(req.url, landing);
  if (!url) throw new Error('wyqqh 服务只接受 wyqqh.pku.edu.cn 的地址');
  // Just signed in and the plugin wants the landing page itself: that answer is already in hand.
  if (fresh && url === landing) return fresh;
  const res = await campusFetch(SESSION, { ...req, url, followRedirects: true, headers: { ...APP_HEADERS, ...req.headers } });
  if (wyqqhSessionLost(res.status, res.url, res.body)) {
    if (retried) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('wyqqh') }));
    landing = null;
    await resetSession(SESSION);
    return request(req, true);
  }
  return res;
}

registerCampusService(SESSION, {
  request: (req) => request(req),
  async reset() {
    landing = null;
    await resetSession(SESSION);
    await resetSession('wyqqh-open');
  },
  /** The signed-in consent page for the browser (the user changes the consent there). */
  async handoff() {
    const { location } = await portalHandoff('wyqqh-open', 'wyqqh', 'wyqqh');
    return upgradeHttp(location, HOSTS);
  },
});

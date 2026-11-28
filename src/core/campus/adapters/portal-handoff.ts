import { credentials, serviceName } from '../account';
import { APP_HEADERS, campusFetch, resetSession, type CampusSessionId } from '../http';
import { iaaaSignIn, PORTAL_APP } from '../iaaa';

import { tokenFromLocation } from './portal-token';

import { t } from '@/i18n';

/**
 * Sign in to an app on the info portal's app list (pkucli docs/portal-apps-api.md §0), the same
 * way the card flow starts (account.ts cardFromIaaaToken): IAAA as portal2017 →
 * GET portal2017/ssoLogin.do?_rand&token (portal session, in the service's own jar) →
 * GET util/appSysRedir.do?appId=<id> without following → 302 to the app's callback with a
 * single-use `token`. The caller redeems it with its app; the portal cookies stay in its jar.
 */

const PORTAL_BASE = 'https://portal.pku.edu.cn/portal2017';

export type PortalAppName = 'rec' | 'xiaobei' | 'zhixue' | 'simso' | 'wyqqh' | 'wproc' | 'repair' | 'directory' | 'hospital';

/**
 * Fresh portal hand-off for `appId`: the (absolute) callback URL and its token. `extra` adds query
 * parameters some apps need (simso: `p1=<portletId>`, publicQuery: `p1=personQuery`).
 */
export async function portalHandoff(
  session: CampusSessionId,
  appId: string,
  name: PortalAppName,
  extra: Record<string, string> = {},
): Promise<{ location: string; token: string }> {
  const { username, password } = await credentials();
  const iaaaToken = await iaaaSignIn(PORTAL_APP, username, password, serviceName(name));
  await resetSession(session);
  const sso = await campusFetch(session, {
    url: `${PORTAL_APP.redirectUrl}?_rand=${Math.random()}&token=${encodeURIComponent(iaaaToken)}`,
    followRedirects: false,
    headers: APP_HEADERS,
  });
  if (sso.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('portal'), status: sso.status }));
  const redir = await campusFetch(session, {
    url: `${PORTAL_BASE}/util/appSysRedir.do?appId=${encodeURIComponent(appId)}${Object.entries(extra).map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('')}`,
    followRedirects: false,
    headers: APP_HEADERS,
  });
  const token = tokenFromLocation(redir.location);
  if (!redir.location || !token) {
    if (__DEV__) console.log(`[${session}] appSysRedir →`, redir.status, redir.location?.split('?')[0]);
    throw new Error(t('app.campus.errors.noCredential', { service: serviceName(name) }));
  }
  const location = /^https?:\/\//i.test(redir.location) ? redir.location : `https://portal.pku.edu.cn${redir.location}`;
  return { location, token };
}

import { serviceName } from '../account';
import { campusFetch, type CampusResponse, type CampusSessionId, type RequestOptions } from '../http';

import { resolveLocation, upgradeHttp } from './life-session';

import { t } from '@/i18n';

export const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';

type ServiceKey = Parameters<typeof serviceName>[0];

/**
 * Follow redirects ourselves: every hop stays on `hosts` (a Location elsewhere stops the chain and
 * is not requested) and plain-http hops to those hosts are upgraded to https. The last response
 * comes back with the final URL. When `campusOnly` is set, a transport failure to that host reads
 * "campus network only" instead of the raw native error.
 */
export async function followHops(
  session: CampusSessionId,
  req: RequestOptions,
  hosts: readonly string[],
  opts: { campusOnly?: { host: string; service: ServiceKey }; maxHops?: number } = {},
): Promise<CampusResponse & { url: string }> {
  let url = upgradeHttp(req.url, hosts);
  let res: CampusResponse;
  const send = async (r: RequestOptions) => {
    try {
      return await campusFetch(session, { ...r, followRedirects: false });
    } catch (e) {
      const host = /^https?:\/\/([^/:?#]+)/i.exec(r.url)?.[1];
      if (opts.campusOnly && host === opts.campusOnly.host) {
        if (__DEV__) console.log(`[${session}] network error`, e instanceof Error ? e.message : e);
        throw new Error(t('app.campus.errors.offCampusHost', { service: serviceName(opts.campusOnly.service), host }));
      }
      throw e;
    }
  };
  res = await send({ ...req, url });
  for (let hop = 0; hop < (opts.maxHops ?? 10) && res.status >= 300 && res.status < 400 && res.location; hop++) {
    const next = upgradeHttp(resolveLocation(res.location, url), hosts);
    const host = /^https:\/\/([^/:?#]+)/i.exec(next)?.[1];
    if (!host || !hosts.includes(host)) break;
    url = next;
    res = await send({ url, headers: req.headers });
  }
  return { ...res, url };
}

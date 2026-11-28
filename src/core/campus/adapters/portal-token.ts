/**
 * The portal's app hand-off (pkucli docs/portal-apps-api.md §0):
 * GET portal2017/util/appSysRedir.do?appId=<id> → 302 Location: https://<host>/<callback>?token=<T>&_rand=…
 * The token is single use. Pure, so it is unit-tested without the native HTTP module.
 */

/** The `token` query parameter of a portal hand-off Location (absolute or relative), or null. */
export function tokenFromLocation(location: string | null | undefined): string | null {
  if (!location) return null;
  const m = /[?&#]token=([^&#]+)/.exec(location);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1].replace(/\+/g, ' ')) || null;
  } catch {
    return null;
  }
}

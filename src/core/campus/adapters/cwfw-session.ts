/**
 * When the 财务门户 (cwfw) session is gone, so the adapter signs in again instead of handing the
 * plugin a login page. Pure, unit-tested without the native HTTP module.
 */

/**
 * A dead session, as the server answers it (observed 2026-12-07):
 * - WF_CWBS/*.action without a session: HTTP 200, a 113-byte page whose only content is
 *   `window.location = "login.jsp"` (no Chinese text at all);
 * - pages: the "系统超时" page pointing at login.html, or a bounce to IAAA (pkucli login.rs).
 * Since about 2026-12-14 a sessionless WF_CWBS/*.action instead answers HTTP 404 with the site's
 * generic "抱歉，您访问的页面不存在" page (the same for real and made-up actions; .jsp pages still
 * redirect to login.html), so that 404 means "sign in again" too.
 */
export function cwfwSessionExpired(res: { url: string; body: string; status?: number }): boolean {
  if (res.url.includes('iaaa.pku.edu.cn')) return true;
  if (res.status === 404 && /\.action(?:[?#]|$)/.test(res.url) && res.body.includes('您访问的页面不存在')) return true;
  if (res.body.length > 8000) return false;
  if (/(?:window|top|parent|document)\.location(?:\.href)?\s*=\s*["'][^"']*login\.(?:jsp|html)/.test(res.body)) return true;
  return /login\.(?:html|jsp)/.test(res.body) && /系统超时|会话超时|重新登录/.test(res.body);
}

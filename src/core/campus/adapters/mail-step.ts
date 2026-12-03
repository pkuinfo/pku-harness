/** Pure parsing for the mail login (adapters/mail.ts), kept apart so tests need no native modules. */

const ENTRY = 'https://mailh.qiye.163.com';

const query = (url: string, name: string) => {
  const m = new RegExp(`[?&]${name}=([^&#]*)`).exec(url);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1].replace(/\+/g, ' '));
  } catch {
    return m[1];
  }
};

const absolute = (location: string, base: string) => (/^https?:\/\//i.test(location) ? location : `${/^https?:\/\/[^/]+/i.exec(base)?.[0] ?? ''}${location}`);

/** NetEase's own login messages (login_util.js on mail.stu.pku.edu.cn), for when msgHl is missing. */
const MESSAGES: Record<string, string> = {
  'ERR.LOGIN.PASSERR': '用户名和密码不匹配',
  'ERR.LOGIN.USERNOTEXIST': '该账号不存在，请确认账号',
  'ERR.LOGIN.USERNOTEXIS': '该账号不存在，请确认账号',
  'ERR.LOGIN.USERSTATUS': '该账号已被禁用或已删除，请联系管理员',
  'ERR.LOGIN.USEREXP': '该账号已过期，请联系管理员',
  'ERR.LOGIN.USRSEXP': '该账号已过期，请联系管理员',
  'ERR.LOGIN.IPDENY': '登录失败，IP 在黑名单中',
  'ERR.LOGIN.SYSTEMBUSY': '登录系统繁忙，请稍后再试',
  'ERR.REQ.VERIFYCODE': '错误密码输入次数过多，请稍后再试',
  'ERR.REQ.VERI': '错误密码输入次数过多，请稍后再试',
};

export type LoginStep =
  | { kind: 'sms'; url: string; account: string; mobile: string }
  | { kind: 'done'; sid: string; host: string }
  | { kind: 'failed'; code: string | null; message: string | null };

/**
 * What a login step's redirect means: the SMS page, signed in (sid + mail host), or a failure.
 * A failure goes back to the login page with `msg=ERR.LOGIN.…` and the server's own text in `msgHl`.
 */
export function loginStep(location: string | null | undefined): LoginStep {
  if (!location) return { kind: 'failed', code: null, message: null };
  const url = absolute(location, ENTRY);
  if (url.includes('/static/login/sms/')) return { kind: 'sms', url, account: query(url, 'account_name') ?? '', mobile: query(url, 'mobile') ?? '' };
  const sid = query(url, 'sid');
  const host = /^https:\/\/([a-z0-9.-]+\.qiye\.163\.com)\//i.exec(url)?.[1];
  if (sid && host) return { kind: 'done', sid, host };
  const code = query(url, 'msg') ?? query(url, 'errorType');
  return { kind: 'failed', code, message: query(url, 'msgHl') || (code ? (MESSAGES[code] ?? null) : null) };
}

/**
 * Request headers as the web client sends them (sirius-web, captured 2026-12-03). The js6 RPC
 * answers in JSON only for `accept: application/json` exactly; any other Accept (even the usual
 * browser list of JSON, text and any type) gets the same answer as XML. JSON bodies go as
 * `application/json;charset=UTF-8`.
 */
export function webRequestHeaders(contentType: string | undefined, headers: Record<string, string> = {}): { contentType: string | undefined; headers: Record<string, string> } {
  const rest = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(content-type|accept)$/i.test(k)));
  const given = Object.entries(headers).find(([k]) => /^accept$/i.test(k))?.[1];
  const type = contentType ?? Object.entries(headers).find(([k]) => /^content-type$/i.test(k))?.[1];
  return {
    contentType: type && /json/i.test(type) ? 'application/json;charset=UTF-8' : type,
    headers: { ...rest, accept: given ?? 'application/json' },
  };
}

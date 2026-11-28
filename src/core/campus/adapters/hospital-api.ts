/**
 * 校医院 (PKU hospital, 222.29.72.252), pure parts: which URLs a plugin may send, the exact query
 * each page of the official web clients builds, and how to read their answers. pkucli
 * docs/portal-services-api.md §4 (captured 2026-11-28). No native imports, so it is unit-tested.
 *
 * Two apps on one campus IP, plain HTTP (PKU's own choice; the release build allows cleartext to
 * this IP only):
 * - i看牙 (port 80): jQuery pages; every call is POST with query parameters only, the session is
 *   `sessionKey` (the portal hand-off token) + `uid` (student ID) in the query, no cookie.
 * - 体检/检验/检查报告 (port 8080, /hospital): AngularJS; POST with query parameters and the
 *   JSESSIONID cookie, behind a 手机令牌 / SMS second factor.
 *
 * Plugins send paths (or full URLs on these two origins) from a fixed allow-list. The adapter adds
 * the session (sessionKey, uid, name, phone), so plugins never see it, and scrubs it from answers.
 */

export const HOST = '222.29.72.252';
export const DENTAL_ORIGIN = `http://${HOST}`;
export const REPORTS_ORIGIN = `http://${HOST}:8080`;

/** i看牙 calls a plugin may make (pages: Sappt.html, SapptDtl.html, List.html). */
export const DENTAL_OPS = ['GetNeeds', 'GetDoctor', 'GetYyrq', 'GetApptList', 'Upload', 'UpdateAppt'] as const;
export type DentalOp = (typeof DENTAL_OPS)[number];

/** Report calls a plugin may make (HealthListController.js, LaboratoryScienceListController.js, MainCtrl.js). */
export const REPORT_OPS = {
  '/hospital/isUserLogged.do': 'isUserLogged',
  '/hospital/ctrl/health/listAllDirs.do': 'healthDirs',
  '/hospital/ctrl/health/listAllFiles.do': 'healthFiles',
  '/hospital/ctrl/health/downloadFile.do': 'healthDownload',
  '/hospital/ctrl/laboratoryScience/listAllFiles.do': 'labFiles',
  '/hospital/ctrl/laboratoryScience/downloadFile.do': 'labDownload',
} as const;
export type ReportOp = (typeof REPORT_OPS)[keyof typeof REPORT_OPS];

/** Local answer (no network): the booking profile without the phone number or the session. */
export const PROFILE_PATH = '/harness/profile';

export type Target =
  | { app: 'dental'; op: DentalOp; params: Record<string, string> }
  | { app: 'reports'; op: ReportOp; params: Record<string, string> }
  | { app: 'local'; op: 'profile'; params: Record<string, string> };

function parseQuery(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of q.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const k = i < 0 ? part : part.slice(0, i);
    const v = i < 0 ? '' : part.slice(i + 1);
    try {
      out[decodeURIComponent(k.replace(/\+/g, ' '))] = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      return {};
    }
  }
  return out;
}

/**
 * The allow-list (hard rule: only http://222.29.72.252 and http://222.29.72.252:8080). A path, or
 * a full URL on exactly one of the two origins, naming one of the calls above. Anything else
 * (another host, https, another port, user info, `..`, backslashes, a fragment, an unknown path)
 * is null and the adapter refuses it.
 */
export function resolveTarget(url: string): Target | null {
  if (typeof url !== 'string' || !url || url.length > 2000) return null;
  if (/[\\\s#]/.test(url) || /[\u0000-\u001f]/.test(url)) return null;
  let origin: string | null = null;
  let rest = url;
  const abs = /^([a-z][a-z0-9+.-]*):\/\/([^/?]*)(.*)$/i.exec(url);
  if (abs) {
    if (abs[1].toLowerCase() !== 'http') return null;
    const authority = abs[2].toLowerCase();
    if (authority === HOST) origin = DENTAL_ORIGIN;
    else if (authority === `${HOST}:8080`) origin = REPORTS_ORIGIN;
    else return null;
    rest = abs[3] || '/';
  } else if (!url.startsWith('/') || url.startsWith('//')) {
    return null;
  }
  const q = rest.indexOf('?');
  const path = q < 0 ? rest : rest.slice(0, q);
  if (path.split('/').some((seg) => seg === '..' || seg === '.')) return null;
  const params = q < 0 ? {} : parseQuery(rest.slice(q + 1));

  if (path.startsWith('/api/Appt/') && origin !== REPORTS_ORIGIN) {
    const op = path.slice('/api/Appt/'.length);
    if ((DENTAL_OPS as readonly string[]).includes(op)) return { app: 'dental', op: op as DentalOp, params };
    return null;
  }
  if (path in REPORT_OPS && origin !== DENTAL_ORIGIN) return { app: 'reports', op: REPORT_OPS[path as keyof typeof REPORT_OPS], params };
  if (path === PROFILE_PATH && origin === null) return { app: 'local', op: 'profile', params };
  return null;
}

// ── i看牙 ───────────────────────────────────────────────────────────────────────────────────

/** What /api/api/accounts/validate answers (login/iaaaback.html) and the adapter keeps in memory. */
export type DentalSession = {
  sessionKey: string;
  uid: string;
  name: string;
  phone: string;
  /** children1..3 from the profile (儿童口腔 books in a child's name); '' when unset. */
  children: [string, string, string];
};

const clean = (v: unknown) => (typeof v === 'string' && v !== 'null' && v !== 'undefined' ? v.trim() : '');

/**
 * login/iaaaback.html: POST /api/api/accounts/validate?sessionKey=<T> → { errCode: "0", user: {
 * token, userid, username, phone, children1..3 } }; the page keeps them in localStorage.
 */
export function parseValidate(body: string): DentalSession | { error: string } {
  type Validate = { errCode?: unknown; errMsg?: unknown; user?: Record<string, unknown> };
  let j: Validate | null;
  try {
    j = JSON.parse(body) as Validate | null;
  } catch {
    return { error: 'i看牙登录响应无法解析' };
  }
  if (!j || String(j.errCode) !== '0' || !j.user) return { error: clean(j?.errMsg) || 'i看牙登录失败' };
  const u = j.user;
  const sessionKey = clean(u.token);
  const uid = clean(u.userid);
  if (!sessionKey || !uid) return { error: 'i看牙登录失败：未拿到凭证' };
  return { sessionKey, uid, name: clean(u.username), phone: clean(u.phone), children: [clean(u.children1), clean(u.children2), clean(u.children3)] };
}

const DIGITS = /^\d{1,12}$/;

function need(params: Record<string, string>, key: string, label: string): string {
  const v = (params[key] ?? '').trim();
  if (!DIGITS.test(v)) throw new Error(`i看牙请求缺少${label}（${key}）`);
  return v;
}

export const isDentalWrite = (op: DentalOp) => op === 'Upload' || op === 'UpdateAppt';

/**
 * The query each page builds, in the page's order, with the session filled in by us; whatever
 * the plugin put for sessionKey / uid / id / name / phone is ignored.
 */
export function dentalQuery(op: DentalOp, params: Record<string, string>, s: DentalSession): [string, string][] {
  switch (op) {
    // Sappt.html: url "/api/Appt/GetNeeds?sessionKey="+token+"&uid="+userid
    case 'GetNeeds':
      return [['sessionKey', s.sessionKey], ['uid', s.uid]];
    // SapptDtl.html refreshData(): "/api/Appt/GetDoctor?sessionKey="+token+"&need="+NeedId+"&uid="+userid
    case 'GetDoctor':
      return [['sessionKey', s.sessionKey], ['need', need(params, 'need', '项目')], ['uid', s.uid]];
    // SapptDtl.html $(".rpt").click: "/api/Appt/GetYyrq?sessionKey="+token+"&uid="+userid+"&need="+NeedId+"&doctor="+this.value
    case 'GetYyrq':
      return [['sessionKey', s.sessionKey], ['uid', s.uid], ['need', need(params, 'need', '项目')], ['doctor', need(params, 'doctor', '医生')]];
    // List.html refreshData(): "/api/Appt/GetApptList?sessionKey="+token+"&uid="+userid
    case 'GetApptList':
      return [['sessionKey', s.sessionKey], ['uid', s.uid]];
    // SapptDtl.html $(".online").click (inside .rpt / .childrenrpt):
    //   "/api/Appt/Upload?sessionKey="+token+"&id="+userid+"&name="+username+"&yyxh="+this.value+"&phone="+phone
    // with name = the checked child (#rchildren1..3) for 儿童口腔(15岁以下).
    case 'Upload': {
      const yyxh = need(params, 'yyxh', '号源');
      // Both click handlers stop first when no phone is on file.
      if (!s.phone) throw new Error('请在【我的】设置中添加联系方式！（i看牙个人资料里没有手机号，先在 i看牙 网页的「我的」里填写）');
      let name = s.name;
      const child = (params.child ?? '').trim();
      if (child) {
        if (!/^[123]$/.test(child)) throw new Error('child 只能是 1、2 或 3');
        name = s.children[Number(child) - 1];
        if (!name) throw new Error('请在【我的】设置中添加儿童！');
      }
      if (!name) throw new Error('i看牙个人资料里没有姓名');
      return [['sessionKey', s.sessionKey], ['id', s.uid], ['name', name], ['yyxh', yyxh], ['phone', s.phone]];
    }
    // List.html $(".updatecancel").click: "/api/Appt/UpdateAppt?sessionKey="+token+"&uid="+userid+"&yyxh="+$(".edityyxh").text()
    case 'UpdateAppt':
      return [['sessionKey', s.sessionKey], ['uid', s.uid], ['yyxh', need(params, 'yyxh', '预约序号')]];
  }
}

export const queryString = (pairs: [string, string][]) => pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

type DentalEnvelope = { Head?: { ErrorNo?: unknown; ErrorStr?: unknown; Token?: unknown }; Data?: unknown; message?: unknown; Message?: unknown };

const parse = <T>(body: string): T | null => {
  try {
    const j = JSON.parse(body) as unknown;
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as T) : null;
  } catch {
    return null;
  }
};

/**
 * Signed out: HTTP 401, the `message` answer every page checks first (`msg.hasOwnProperty("message")`,
 * ASP.NET's own errors say `Message`), or an error head that talks about the login.
 */
export function dentalLost(status: number, body: string): boolean {
  if (status === 401) return true;
  const j = parse<DentalEnvelope>(body);
  if (!j) return false;
  if (!j.Head && (j.message != null || j.Message != null)) return true;
  const no = j.Head?.ErrorNo;
  if (no == null || String(no) === '0') return false;
  return /登录|过期|失效|会话|session|token|授权/i.test(String(j.Head?.ErrorStr ?? ''));
}

/** Remove the session from an answer: every copy of the secrets, and `Head.Token`. */
export function scrubDental(body: string, hide: string[]): string {
  let out = body;
  for (const s of hide) if (s && s.length >= 4) out = out.split(s).join('');
  const j = parse<DentalEnvelope>(out);
  if (j?.Head && 'Token' in j.Head) {
    delete j.Head.Token;
    out = JSON.stringify(j);
  }
  return out;
}

/** The profile a plugin may see: name and children (for 儿童口腔), whether a phone is on file. */
export function profileBody(s: DentalSession): string {
  return JSON.stringify({ Head: { ErrorNo: '0', ErrorStr: '' }, Data: { name: s.name, hasPhone: Boolean(s.phone), children: s.children.map((name, i) => ({ child: i + 1, name })).filter((c) => c.name) } });
}

// ── 体检 / 检验 / 检查报告 ─────────────────────────────────────────────────────────────────

/** The portal app ids of the three report entries (any one opens the same /hospital session). */
export const REPORT_APP_IDS = ['healthRecord', 'laboratoryScience', 'laboratoryScienceR'] as const;

/** The portal hand-off Location for the reports: http://222.29.72.252:8080/hospital/portalSSOLogin.do?moduleID=…&token=…, else null. */
export function reportsEntry(location: string | null | undefined): string | null {
  if (!location) return null;
  return location.startsWith(`${REPORTS_ORIGIN}/hospital/portalSSOLogin.do?`) && /[?&]token=/.test(location) ? location : null;
}

/** The cache buster of downloadFile(): new Date().getTime() + Math.random().toString(36).substring(2). */
export const downloadRand = (now = Date.now(), rnd = Math.random()) => `${now}${rnd.toString(36).substring(2)}`;

/** LaboratoryScienceListController.js listAllFiles(): its date pattern and range checks, in order. */
const DATE_PATTERN =
  /^((?!0000)[0-9]{4}((0[1-9]|1[0-2])(0[1-9]|1[0-9]|2[0-8])|(0[13-9]|1[0-2])(29|30)|(0[13578]|1[02])31)|([0-9]{2}(0[48]|[2468][048]|[13579][26])|(0[48]|[2468][048]|[13579][26])00)0229)$/;
export const LAB_MIN_DATE = '20220901';

export type ReportCall = { method: 'GET' | 'POST'; query: [string, string][]; download: boolean };

/**
 * The method and query each controller sends ($http with `params` = query string, no body).
 * `today` is YYYYMMDD in Beijing time (the page's maxDate).
 */
export function reportCall(op: ReportOp, params: Record<string, string>, today: string, rand = downloadRand()): ReportCall {
  const key = () => {
    const k = params.key ?? '';
    if (!k || k.length > 300) throw new Error('报告缺少 key');
    return k;
  };
  const type = () => {
    if (params.type !== 'Lis' && params.type !== 'Ris') throw new Error('type 只能是 Lis（检验）或 Ris（检查）');
    return params.type;
  };
  switch (op) {
    // MainCtrl.js isUserLogged(): POST /hospital/isUserLogged.do
    case 'isUserLogged':
    // HealthListController.js listAllDirs(): POST, no params
    case 'healthDirs':
      return { method: 'POST', query: [], download: false };
    // HealthListController.js listAllFiles(dir): POST params { year: dir }
    case 'healthFiles': {
      const year = params.year ?? '';
      if (!/^\d{4}$/.test(year)) throw new Error('体检报告年份格式不对（YYYY）');
      return { method: 'POST', query: [['year', year]], download: false };
    }
    // HealthListController.js downloadFile(year, key): location.href = downloadFile.do?year=&key=&_rand=
    case 'healthDownload': {
      const year = params.year ?? '';
      if (!/^\d{4}$/.test(year)) throw new Error('体检报告年份格式不对（YYYY）');
      return { method: 'GET', query: [['year', year], ['key', key()], ['_rand', rand]], download: true };
    }
    // LaboratoryScienceListController.js listAllFiles(): checks, then POST params { type, startDate, endDate }
    case 'labFiles': {
      const t = type();
      const start = (params.startDate ?? '').trim();
      const end = (params.endDate ?? '').trim();
      if (!start) throw new Error('请输入起始日期');
      if (!end) throw new Error('请输入结束日期');
      if (!DATE_PATTERN.test(start)) throw new Error('起始日期格式不正确');
      if (!DATE_PATTERN.test(end)) throw new Error('终止日期格式不正确');
      if (start < LAB_MIN_DATE) throw new Error('起始日期不能早于 2022-09-01');
      if (end > today) throw new Error('结束日期不能晚于今天');
      if (start > end) throw new Error('起始日期不能晚于结束日期');
      return { method: 'POST', query: [['type', t], ['startDate', start], ['endDate', end]], download: false };
    }
    // LaboratoryScienceListController.js downloadFile(type, key): downloadFile.do?type=&key=&_rand=
    case 'labDownload':
      return { method: 'GET', query: [['type', type()], ['key', key()], ['_rand', rand]], download: true };
  }
}

export type Gate = { success: boolean; pass: boolean; otpBind: boolean; mobileMask: string | null; errMsg: string | null };

/** isMobileAuthen(): GET getCheckCodePass.do → { success, checkCodePass, otpBind, mobileMask, errMsg }. */
export function parseGate(body: string): Gate {
  const j = parse<{ success?: unknown; checkCodePass?: unknown; otpBind?: unknown; mobileMask?: unknown; errMsg?: unknown }>(body);
  if (!j) return { success: false, pass: false, otpBind: false, mobileMask: null, errMsg: '报告系统没有正常响应' };
  return {
    success: j.success === true,
    pass: j.checkCodePass === true,
    otpBind: j.otpBind === true,
    mobileMask: typeof j.mobileMask === 'string' && j.mobileMask ? j.mobileMask : null,
    errMsg: typeof j.errMsg === 'string' && j.errMsg ? j.errMsg : null,
  };
}

/** validOTPCode.do / validSMSCode.do / sendSMSCode.do → { success, errMsg }. */
export function parseResult(body: string): { success: boolean; errMsg: string | null } {
  const j = parse<{ success?: unknown; errMsg?: unknown; msg?: unknown }>(body);
  const msg = j?.errMsg ?? j?.msg;
  return { success: j?.success === true, errMsg: typeof msg === 'string' && msg ? msg : null };
}

/** Signed out of /hospital: 401 (the app's interceptor → /hospital2017/login.jsp), or a bounce to a login page. */
export function reportsLost(status: number, location: string | null | undefined, url: string, body: string): boolean {
  if (status === 401) return true;
  if (status >= 300 && status < 400 && /login\.jsp|iaaa\.pku\.edu\.cn/i.test(location ?? '')) return true;
  if (/\/hospital2017\/login\.jsp/i.test(url)) return true;
  return body.length < 20_000 && /<html/i.test(body) && /login\.jsp/i.test(body);
}

/** A listing that says the second factor is not done (the gate is per session, maybe per call). */
export function gateRefused(body: string): boolean {
  const j = parse<{ success?: unknown; msg?: unknown; errMsg?: unknown }>(body);
  if (!j || j.success !== false) return false;
  return /验证|令牌|校验码|验证码/.test(`${j.msg ?? ''}${j.errMsg ?? ''}`);
}

/** A PDF answer read as base64 ("%PDF" = "JVBER"). */
export const isPdfBase64 = (b64: string) => b64.replace(/^\s+/, '').startsWith('JVBER');

/** YYYYMMDD in Beijing time (the report pages' maxDate is the server's today). */
export function beijingYmd(now = Date.now()): string {
  const d = new Date(now + 8 * 3600_000);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

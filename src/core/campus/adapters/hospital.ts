import { registerCampusService, serviceName } from '../account';
import { credentials } from '../credentials';
import { campusFetch, cookieValue, resetSession, type CampusResponse, type CampusSessionId, type RequestOptions } from '../http';
import { currentCodeAsync } from '../otp';
import { askVerification } from '../verify';

import {
  beijingYmd,
  DENTAL_ORIGIN,
  dentalLost,
  dentalQuery,
  gateRefused,
  isDentalWrite,
  isPdfBase64,
  parseGate,
  parseResult,
  parseValidate,
  profileBody,
  queryString,
  reportCall,
  reportsEntry,
  reportsLost,
  REPORTS_ORIGIN,
  resolveTarget,
  scrubDental,
  type DentalOp,
  type DentalSession,
  type ReportOp,
} from './hospital-api';
import { clearReportFiles, openReportPdf } from './hospital-pdf';
import { portalHandoff } from './portal-handoff';

import { t } from '@/i18n';

/**
 * 校医院 (222.29.72.252): i看牙 dental booking (port 80) and 体检/检验/检查报告 (port 8080).
 * pkucli docs/portal-services-api.md §4 (captured 2026-11-28); the page logic each call mirrors is
 * cited in hospital-api.ts. Campus network only, plain HTTP (PKU's choice; the release build has a
 * cleartext exception for this IP only). Nothing here is logged: the answers are medical data.
 *
 * i看牙: portal hand-off (appId dentistAppointment) → Location /login/iaaaback.html?token=T →
 *   POST /api/api/accounts/validate?sessionKey=T → user { token, userid, username, phone,
 *   children1..3 }, kept in memory only. Plugins send /api/Appt/<op> with the op's own fields
 *   (need, doctor, yyxh, child); we add sessionKey, uid / id, name and phone in the page's order
 *   and scrub the key from the answer. A write (Upload = book, UpdateAppt = cancel) is never
 *   replayed: on a lost session it fails and the next try signs in again.
 *
 * Reports: portal hand-off (appId healthRecord) → GET /hospital/portalSSOLogin.do?moduleID&token
 *   → JSESSIONID. Before the first report call of a session we pass the page's second factor
 *   (isMobileAuthen / checkCode): the harness's own 手机令牌 code (otp.ts), else the user types it
 *   (or an SMS code when no 手机令牌 is bound) in the app's verification prompt. The SMS is only
 *   sent when the user taps the prompt's send button (never automatically, also not after a
 *   dropped session). Codes are never stored. downloadFile.do never returns bytes to a plugin: the PDF opens in the phone's viewer
 *   (hospital-pdf.ts) and the plugin gets { success, opened }.
 */

const DENTAL: CampusSessionId = 'hospital';
const REPORTS: CampusSessionId = 'hospital-reports';
const DENTAL_APP_ID = 'dentistAppointment';
const REPORTS_APP_ID = 'healthRecord';
const UA = 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36';
const HEADERS = { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9', 'x-requested-with': 'XMLHttpRequest' };
const PDF_TIMEOUT_MS = 60_000;

let dental: DentalSession | null = null;
let dentalSigningIn: Promise<DentalSession> | null = null;
let reportsReady = false;
let reportsSigningIn: Promise<void> | null = null;
let gatePassed = false;
let gating: Promise<void> | null = null;

/** Any transport failure on 222.29.72.252 means it isn't reachable: almost always off campus. */
async function hospitalFetch(session: CampusSessionId, req: RequestOptions): Promise<CampusResponse> {
  try {
    return await campusFetch(session, { followRedirects: false, ...req, headers: { ...HEADERS, ...req.headers } });
  } catch {
    throw new Error(t('app.campus.errors.hospitalOffCampus'));
  }
}

const bare = (url: string) => url.split('?')[0];
const local = (url: string, body: string): CampusResponse => ({ status: 200, url, headers: { 'content-type': 'application/json' }, location: null, body });

// ── i看牙 ───────────────────────────────────────────────────────────────────────────────────

async function dentalLogin(): Promise<DentalSession> {
  dental = null;
  const { token } = await portalHandoff(DENTAL, DENTAL_APP_ID, 'hospital');
  // login/iaaaback.html: POST /api/api/accounts/validate?sessionKey=<token>
  const res = await hospitalFetch(DENTAL, {
    url: `${DENTAL_ORIGIN}/api/api/accounts/validate?${queryString([['sessionKey', token]])}`,
    method: 'POST',
    headers: { accept: 'application/json, text/javascript, */*; q=0.01', referer: `${DENTAL_ORIGIN}/login/iaaaback.html` },
  });
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('hospital'), status: res.status }));
  const parsed = parseValidate(res.body);
  if ('error' in parsed) throw new Error(t('app.campus.errors.signInReason', { service: serviceName('hospital'), reason: parsed.error }));
  dental = parsed;
  return parsed;
}

function dentalSignIn() {
  dentalSigningIn ??= dentalLogin().finally(() => {
    dentalSigningIn = null;
  });
  return dentalSigningIn;
}

async function dentalRequest(op: DentalOp, params: Record<string, string>, retried = false): Promise<CampusResponse> {
  const s = dentalSigningIn ? await dentalSigningIn : (dental ?? (await dentalSignIn()));
  const url = `${DENTAL_ORIGIN}/api/Appt/${op}?${queryString(dentalQuery(op, params, s))}`;
  // Every page: $.ajax({ type: "POST", url, dataType: "json" }), no body.
  const res = await hospitalFetch(DENTAL, { url, method: 'POST', headers: { accept: 'application/json, text/javascript, */*; q=0.01', referer: `${DENTAL_ORIGIN}/index.html` } });
  if (dentalLost(res.status, res.body)) {
    dental = null;
    // A booking or cancel is never sent twice: the user (or the agent, after asking) tries again.
    if (retried || isDentalWrite(op)) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('hospital') }));
    await dentalSignIn();
    return dentalRequest(op, params, true);
  }
  return { status: res.status, url: bare(url), headers: res.headers, location: null, body: scrubDental(res.body, [s.sessionKey]) };
}

// ── Reports ─────────────────────────────────────────────────────────────────────────────────

async function reportsLogin() {
  reportsReady = false;
  gatePassed = false;
  const { location } = await portalHandoff(REPORTS, REPORTS_APP_ID, 'hospital');
  const entry = reportsEntry(location);
  if (!entry) throw new Error(t('app.campus.errors.noCredential', { service: serviceName('hospital') }));
  const res = await hospitalFetch(REPORTS, { url: entry, headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } });
  if (res.status >= 400) throw new Error(t('app.campus.errors.signInHttp', { service: serviceName('hospital'), status: res.status }));
  if (!cookieValue(REPORTS, `${REPORTS_ORIGIN}/hospital/`, 'JSESSIONID')) throw new Error(t('app.campus.errors.rejected', { service: serviceName('hospital') }));
  reportsReady = true;
}

function reportsSignIn() {
  reportsSigningIn ??= reportsLogin().finally(() => {
    reportsSigningIn = null;
  });
  return reportsSigningIn;
}

const ACCOUNT = `${REPORTS_ORIGIN}/hospital/ctrl/account`;
const json = { accept: 'application/json, text/plain, */*', referer: `${REPORTS_ORIGIN}/hospital/` };

/** checkCode(): POST validOTPCode.do?otpCode= / validSMSCode.do?smsCode= (params, no body). */
async function redeem(kind: 'otp' | 'sms', code: string) {
  const digits = code.replace(/\s+/g, '');
  const url = kind === 'otp' ? `${ACCOUNT}/validOTPCode.do?${queryString([['otpCode', digits]])}` : `${ACCOUNT}/validSMSCode.do?${queryString([['smsCode', digits]])}`;
  return parseResult((await hospitalFetch(REPORTS, { url, method: 'POST', headers: json })).body);
}

/** isMobileAuthen() then checkCode(), as HealthListController.js / LaboratoryScienceListController.js do. */
async function passGate() {
  const gate = parseGate((await hospitalFetch(REPORTS, { url: `${ACCOUNT}/getCheckCodePass.do?_rand=${Math.random()}`, headers: json })).body);
  if (!gate.success) throw new Error(gate.errMsg ?? t('app.campus.errors.sessionLost', { service: serviceName('hospital') }));
  if (gate.pass) return;
  const service = serviceName('hospital');
  if (gate.otpBind) {
    // 手机令牌: the harness's own authenticator first (like iaaa.ts signInLocked), then the prompt.
    const { username } = await credentials();
    let auto = await currentCodeAsync(username);
    if (auto && auto.remainingSeconds < 3) {
      await new Promise((r) => setTimeout(r, auto!.remainingSeconds * 1000 + 200));
      auto = await currentCodeAsync(username);
    }
    if (auto && (await redeem('otp', auto.code)).success) return;
    const code = await askVerification({ mode: 'otp', service });
    if (!code) throw new Error(t('app.campus.errors.cancelled'));
    const r = await redeem('otp', code);
    if (!r.success) throw new Error(r.errMsg ?? t('app.campus.errors.cancelled'));
    return;
  }
  // No 手机令牌 bound: the official page sends the SMS on load, but we never do. The prompt asks
  // first and `send` runs only when the user taps its send button, every time the gate is passed
  // (so a dropped session after a used code asks again instead of texting again).
  const send = async () => {
    const r = parseResult((await hospitalFetch(REPORTS, { url: `${ACCOUNT}/sendSMSCode.do`, method: 'POST', headers: json })).body);
    if (!r.success) throw new Error(r.errMsg ?? t('app.campus.errors.sendCodeFailed'));
    return gate.mobileMask ?? undefined;
  };
  const code = await askVerification({ mode: 'sms', sentTo: gate.mobileMask ?? undefined, service, resend: send, sendFirst: true });
  if (!code) throw new Error(t('app.campus.errors.cancelled'));
  const r = await redeem('sms', code);
  if (!r.success) throw new Error(r.errMsg ?? t('app.campus.errors.cancelled'));
}

function ensureGate() {
  gating ??= passGate()
    .then(() => {
      gatePassed = true;
    })
    .finally(() => {
      gating = null;
    });
  return gating;
}

const REPORT_PATHS: Record<ReportOp, string> = {
  isUserLogged: '/hospital/isUserLogged.do',
  healthDirs: '/hospital/ctrl/health/listAllDirs.do',
  healthFiles: '/hospital/ctrl/health/listAllFiles.do',
  healthDownload: '/hospital/ctrl/health/downloadFile.do',
  labFiles: '/hospital/ctrl/laboratoryScience/listAllFiles.do',
  labDownload: '/hospital/ctrl/laboratoryScience/downloadFile.do',
};

async function reportsRequest(op: ReportOp, params: Record<string, string>, retried = false): Promise<CampusResponse> {
  const call = reportCall(op, params, beijingYmd());
  if (reportsSigningIn) await reportsSigningIn;
  if (!reportsReady) await reportsSignIn();
  if (op !== 'isUserLogged' && !gatePassed) await ensureGate();
  const path = REPORT_PATHS[op];
  const url = `${REPORTS_ORIGIN}${path}${call.query.length ? `?${queryString(call.query)}` : ''}`;
  const res = await hospitalFetch(REPORTS, {
    url,
    method: call.method,
    headers: call.download ? { accept: 'application/pdf,*/*', referer: `${REPORTS_ORIGIN}/hospital/` } : json,
    ...(call.download ? { responseType: 'base64' as const, timeoutMs: PDF_TIMEOUT_MS } : {}),
  });
  const lost = reportsLost(res.status, res.location, res.url, call.download ? '' : res.body);
  if (lost || (!call.download && gateRefused(res.body))) {
    if (lost) reportsReady = false;
    gatePassed = false;
    if (retried) throw new Error(t('app.campus.errors.sessionLost', { service: serviceName('hospital') }));
    return reportsRequest(op, params, true);
  }
  if (call.download) {
    if (res.status >= 400 || !isPdfBase64(res.body)) throw new Error(t('app.campus.errors.hospitalReport'));
    await openReportPdf(res.body, params.title?.slice(0, 60) || '校医院报告');
    return local(`${REPORTS_ORIGIN}${path}`, JSON.stringify({ success: true, opened: true }));
  }
  return { status: res.status, url: `${REPORTS_ORIGIN}${path}`, headers: res.headers, location: null, body: res.body };
}

// ── The service ─────────────────────────────────────────────────────────────────────────────

async function request(req: RequestOptions): Promise<CampusResponse> {
  const target = resolveTarget(req.url);
  if (!target || req.multipart) throw new Error(t('app.campus.errors.hospitalUrl'));
  if (target.app === 'local') {
    const s = dentalSigningIn ? await dentalSigningIn : (dental ?? (await dentalSignIn()));
    return local(bare(req.url), profileBody(s));
  }
  if (target.app === 'dental') return dentalRequest(target.op, target.params);
  return reportsRequest(target.op, target.params);
}

registerCampusService('hospital', {
  request: (req) => request(req),
  async reset() {
    dental = null;
    reportsReady = false;
    gatePassed = false;
    clearReportFiles();
    await resetSession(DENTAL);
    await resetSession(REPORTS);
  },
});

import { describe, expect, test } from 'bun:test';

import {
  beijingYmd,
  dentalLost,
  dentalQuery,
  downloadRand,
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
  resolveTarget,
  scrubDental,
  type DentalSession,
} from './hospital-api';

const S: DentalSession = { sessionKey: 'a1b2c3d4e5f60718293a4b5c6d7e8f90', uid: '2400010000', name: '张三', phone: '13600000000', children: ['小明', '', ''] };

describe('resolveTarget (URL allow-list)', () => {
  test('dental paths and full URLs on port 80', () => {
    expect(resolveTarget('/api/Appt/GetNeeds')).toEqual({ app: 'dental', op: 'GetNeeds', params: {} });
    expect(resolveTarget('http://222.29.72.252/api/Appt/GetDoctor?need=26')).toEqual({ app: 'dental', op: 'GetDoctor', params: { need: '26' } });
    expect(resolveTarget('HTTP://222.29.72.252/api/Appt/Upload?yyxh=1&child=1')?.op).toBe('Upload');
  });
  test('report paths and full URLs on port 8080', () => {
    expect(resolveTarget('/hospital/ctrl/health/listAllFiles.do?year=2026')).toEqual({ app: 'reports', op: 'healthFiles', params: { year: '2026' } });
    expect(resolveTarget('http://222.29.72.252:8080/hospital/ctrl/laboratoryScience/downloadFile.do?type=Lis&key=a_b_20261101_c')?.op).toBe('labDownload');
    expect(resolveTarget('/harness/profile')?.app).toBe('local');
  });
  test('rejects other hosts, schemes, ports and tricks', () => {
    for (const u of [
      'https://222.29.72.252/api/Appt/GetNeeds',
      'http://222.29.72.252.evil.com/api/Appt/GetNeeds',
      'http://evil.com/api/Appt/GetNeeds',
      'http://222.29.72.252@evil.com/api/Appt/GetNeeds',
      'http://user@222.29.72.252/api/Appt/GetNeeds',
      'http://222.29.72.252:80/api/Appt/GetNeeds',
      'http://222.29.72.252:8081/hospital/isUserLogged.do',
      'https://portal.pku.edu.cn/portal2017/',
      '//evil.com/api/Appt/GetNeeds',
      'api/Appt/GetNeeds',
      '/api/Appt/../api/accounts/validate',
      '/api/api/accounts/validate?sessionKey=x',
      '/api/Appt/SetPhone',
      '/api/Appt/savefavorites',
      '/hospital/ctrl/account/validOTPCode.do?otpCode=123456',
      '/hospital/ctrl/account/sendSMSCode.do',
      '/hospital/portalSSOLogin.do?token=x',
      '/api/Appt/GetNeeds#x',
      '/api/Appt/GetNeeds\\x',
      '/api/Appt/Get Needs',
      'javascript:alert(1)',
      '',
    ]) {
      expect(resolveTarget(u)).toBeNull();
    }
  });
  test('each app only on its own port', () => {
    expect(resolveTarget('http://222.29.72.252:8080/api/Appt/GetNeeds')).toBeNull();
    expect(resolveTarget('http://222.29.72.252/hospital/isUserLogged.do')).toBeNull();
    expect(resolveTarget('http://222.29.72.252/harness/profile')).toBeNull();
  });
});

describe('i看牙', () => {
  test('parseValidate keeps the session from iaaaback.html', () => {
    const body = JSON.stringify({ errCode: '0', user: { token: S.sessionKey, userid: S.uid, username: '张三', phone: '13600000000', children1: '小明', children2: null, children3: 'null', identityType: '学生' } });
    expect(parseValidate(body)).toEqual(S);
    expect(parseValidate('{"errCode":"1","errMsg":"token过期"}')).toEqual({ error: 'token过期' });
    expect('error' in parseValidate('<html>')).toBe(true);
  });
  test('queries in the page order, session from us', () => {
    expect(queryString(dentalQuery('GetNeeds', { sessionKey: 'evil', uid: 'other' }, S))).toBe(`sessionKey=${S.sessionKey}&uid=${S.uid}`);
    expect(queryString(dentalQuery('GetDoctor', { need: '26' }, S))).toBe(`sessionKey=${S.sessionKey}&need=26&uid=${S.uid}`);
    expect(queryString(dentalQuery('GetYyrq', { need: '26', doctor: '57' }, S))).toBe(`sessionKey=${S.sessionKey}&uid=${S.uid}&need=26&doctor=57`);
    expect(queryString(dentalQuery('UpdateAppt', { yyxh: '2164931' }, S))).toBe(`sessionKey=${S.sessionKey}&uid=${S.uid}&yyxh=2164931`);
  });
  test('Upload mirrors SapptDtl.html .online (self and child)', () => {
    const self = dentalQuery('Upload', { yyxh: '2164931', name: '别人', phone: '1', id: 'x' }, S);
    expect(self).toEqual([['sessionKey', S.sessionKey], ['id', S.uid], ['name', '张三'], ['yyxh', '2164931'], ['phone', '13600000000']]);
    expect(queryString(self)).toContain('name=%E5%BC%A0%E4%B8%89');
    expect(dentalQuery('Upload', { yyxh: '1', child: '1' }, S)[2]).toEqual(['name', '小明']);
    expect(() => dentalQuery('Upload', { yyxh: '1', child: '2' }, S)).toThrow('添加儿童');
    expect(() => dentalQuery('Upload', { yyxh: '1' }, { ...S, phone: '' })).toThrow('联系方式');
  });
  test('ids must be digits', () => {
    expect(() => dentalQuery('GetDoctor', {}, S)).toThrow('need');
    expect(() => dentalQuery('GetYyrq', { need: '26', doctor: '57&uid=1' }, S)).toThrow('doctor');
    expect(() => dentalQuery('Upload', { yyxh: '1 OR 1' }, S)).toThrow('yyxh');
  });
  test('writes', () => {
    expect(isDentalWrite('Upload')).toBe(true);
    expect(isDentalWrite('UpdateAppt')).toBe(true);
    expect(isDentalWrite('GetYyrq')).toBe(false);
  });
  test('lost session', () => {
    expect(dentalLost(401, '')).toBe(true);
    expect(dentalLost(200, '{"message":"sessionKey无效"}')).toBe(true);
    expect(dentalLost(200, '{"Message":"An error has occurred."}')).toBe(true);
    expect(dentalLost(200, '{"Head":{"ErrorNo":"1","ErrorStr":"登录已过期"}}')).toBe(true);
    expect(dentalLost(200, '{"Head":{"ErrorNo":"1","ErrorStr":"该时段已约满"}}')).toBe(false);
    expect(dentalLost(200, '{"Head":{"ErrorNo":"0","ErrorStr":""},"Data":{}}')).toBe(false);
  });
  test('scrub removes the key and Head.Token', () => {
    const body = `{"Head":{"Code":"T","Token":"${S.sessionKey}","ErrorNo":"0"},"Data":{"Needs":[],"echo":"x${S.sessionKey}y"}}`;
    const out = scrubDental(body, [S.sessionKey]);
    expect(out).not.toContain(S.sessionKey);
    expect(JSON.parse(out).Head).toEqual({ Code: 'T', ErrorNo: '0' });
    expect(JSON.parse(out).Data.echo).toBe('xy');
  });
  test('profile hides the phone and the key', () => {
    const p = profileBody(S);
    expect(p).not.toContain(S.phone);
    expect(p).not.toContain(S.sessionKey);
    expect(JSON.parse(p).Data).toEqual({ name: '张三', hasPhone: true, children: [{ child: 1, name: '小明' }] });
  });
});

describe('reports', () => {
  test('hand-off entry must be the reports origin', () => {
    expect(reportsEntry('http://222.29.72.252:8080/hospital/portalSSOLogin.do?moduleID=healthRecord&token=abc')).not.toBeNull();
    expect(reportsEntry('http://evil.com/hospital/portalSSOLogin.do?token=abc')).toBeNull();
    expect(reportsEntry('http://222.29.72.252:8080/hospital/portalSSOLogin.do?moduleID=x')).toBeNull();
    expect(reportsEntry(null)).toBeNull();
  });
  test('calls as the controllers send them', () => {
    expect(reportCall('healthDirs', {}, '20261128')).toEqual({ method: 'POST', query: [], download: false });
    expect(reportCall('healthFiles', { year: '2026' }, '20261128').query).toEqual([['year', '2026']]);
    expect(reportCall('healthDownload', { year: '2026', key: 'k_20260301.pdf' }, '20261128', 'R')).toEqual({ method: 'GET', query: [['year', '2026'], ['key', 'k_20260301.pdf'], ['_rand', 'R']], download: true });
    expect(reportCall('labFiles', { type: 'Ris', startDate: '20260101', endDate: '20261128' }, '20261128').query).toEqual([['type', 'Ris'], ['startDate', '20260101'], ['endDate', '20261128']]);
    expect(reportCall('labDownload', { type: 'Lis', key: 'a_b_20261101_c' }, '20261128', 'R').method).toBe('GET');
  });
  test('lab date checks in the controller order', () => {
    const c = (startDate: string, endDate: string) => () => reportCall('labFiles', { type: 'Lis', startDate, endDate }, '20261128');
    expect(c('', '20261128')).toThrow('请输入起始日期');
    expect(c('2026-01-01', '20261128')).toThrow('起始日期格式不正确');
    expect(c('20260230', '20261128')).toThrow('起始日期格式不正确');
    expect(c('20220801', '20261128')).toThrow('2022-09-01');
    expect(c('20260101', '20261129')).toThrow('不能晚于今天');
    expect(c('20261101', '20261001')).toThrow('不能晚于结束日期');
    expect(() => reportCall('labFiles', { type: 'X', startDate: '20260101', endDate: '20260102' }, '20261128')).toThrow('Lis');
    expect(() => reportCall('healthFiles', { year: '26' }, '20261128')).toThrow('YYYY');
    expect(() => reportCall('healthDownload', { year: '2026' }, '20261128')).toThrow('key');
  });
  test('gate and results', () => {
    expect(parseGate('{"success":true,"checkCodePass":false,"mobileMask":"136****1234","otpBind":true}')).toEqual({ success: true, pass: false, otpBind: true, mobileMask: '136****1234', errMsg: null });
    expect(parseGate('{"success":true,"checkCodePass":true}').pass).toBe(true);
    expect(parseGate('oops').success).toBe(false);
    expect(parseResult('{"success":false,"errMsg":"令牌错误"}')).toEqual({ success: false, errMsg: '令牌错误' });
    expect(gateRefused('{"success":false,"msg":"请先进行手机验证"}')).toBe(true);
    expect(gateRefused('{"success":false,"msg":"起始日期格式不对"}')).toBe(false);
    expect(gateRefused('{"success":true,"rows":[]}')).toBe(false);
  });
  test('lost session', () => {
    expect(reportsLost(401, null, '', '')).toBe(true);
    expect(reportsLost(302, '/hospital2017/login.jsp', '', '')).toBe(true);
    expect(reportsLost(200, null, 'http://222.29.72.252:8080/hospital2017/login.jsp', '')).toBe(true);
    expect(reportsLost(200, null, '', '<html><form action="login.jsp">')).toBe(true);
    expect(reportsLost(200, null, '', '{"success":true,"rows":[]}')).toBe(false);
  });
  test('helpers', () => {
    expect(isPdfBase64('JVBERi0xLjQK')).toBe(true);
    expect(isPdfBase64('PGh0bWw+')).toBe(false);
    expect(downloadRand(1700000000000, 0.5)).toBe('1700000000000i');
    expect(beijingYmd(Date.parse('2026-11-28T17:00:00Z'))).toBe('20261129');
  });
});

/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { pageFromLocation, parseLogin, scrubSimso, SIMSO_PATHS, simsoSessionLost, simsoUrl, simsoWrite, withSession } from './simso-session';

describe('simsoUrl', () => {
  test('prefixes /ssapi', () => {
    expect(simsoUrl('/stuaffair/epiVisitorAppt/getSqzt?flag=home')).toBe('https://simso.pku.edu.cn/ssapi/stuaffair/epiVisitorAppt/getSqzt?flag=home');
    expect(simsoUrl('/ssapi/ec/cet46/stuScore/getStuBasicAndScoreInfo')).toBe('https://simso.pku.edu.cn/ssapi/ec/cet46/stuScore/getStuBasicAndScoreInfo');
  });
  test('refuses login, sid and other hosts', () => {
    expect(simsoUrl('/simsoLogin?token=x')).toBeNull();
    expect(simsoUrl('/ssapi/getLoginInfo')).toBeNull();
    expect(simsoUrl('/logout')).toBeNull();
    expect(simsoUrl('https://evil.example/ssapi/x')).toBeNull();
    expect(simsoUrl('/stuaffair/../x')).toBeNull();
  });
  test('refuses the bypass spellings', () => {
    for (const p of ['/ssapi/./getLoginInfo', '/ssapi/%2e/getLoginInfo', '/ssapi//getLoginInfo', '/ssapi/getLoginInfo;x', '/ssapi/a/%2e%2e/logout']) {
      expect(simsoUrl(p)).toBeNull();
      expect(simsoUrl(`https://simso.pku.edu.cn${p}`)).toBeNull();
    }
    expect(simsoUrl('/stuaffair/epiVisitorAppt/./getSqzt')).toBeNull();
    expect(simsoUrl('/stuaffair/epiVisitorAppt/getSqzt;jsessionid=x')).toBeNull();
    expect(simsoUrl('/stuaffair\\epiVisitorAppt/getSqzt')).toBeNull();
    expect(simsoUrl('/stuaffair/epiVisitorAppt/getSqzt%3F')).toBeNull();
  });
  test('only the plugins\' paths', () => {
    expect(simsoUrl('/stuaffair/epiVisitorAppt/somethingElse')).toBeNull();
    expect(simsoUrl('/ssapi/stuaffair/epiVisitorAppt/getSqzt/x')).toBeNull();
    for (const p of SIMSO_PATHS) expect(simsoUrl(p.replace('/ssapi', ''))).toBe(`https://simso.pku.edu.cn${p}`);
    // Query values may be encoded; only the path must be literal.
    expect(simsoUrl('/stuaffair/epiVisitorAppt/submitSqxx?sqxxid=1&code=a%20b')).toBe('https://simso.pku.edu.cn/ssapi/stuaffair/epiVisitorAppt/submitSqxx?sqxxid=1&code=a%20b');
  });
});

describe('writes', () => {
  test('POSTs and the GETs that change something', () => {
    const u = (p: string) => `https://simso.pku.edu.cn/ssapi/stuaffair/epiVisitorAppt/${p}`;
    expect(simsoWrite(u('saveSqxx'), 'POST')).toBe(true);
    expect(simsoWrite(u('submitSqxx?sqxxid=1'), 'GET')).toBe(true);
    expect(simsoWrite(u('cancelSubmit?sqxxid=1'), undefined)).toBe(true);
    expect(simsoWrite(u('sendEcyzCode?sqxxid=1'), 'GET')).toBe(true);
    expect(simsoWrite(u('getSqzt?flag='), 'GET')).toBe(false);
    expect(simsoWrite(u('getSqxxHis'), undefined)).toBe(false);
  });
});

describe('scrubSimso', () => {
  test('the plugin sees its own URL and no header with the sid', () => {
    const url = 'https://simso.pku.edu.cn/ssapi/stuaffair/epiVisitorAppt/getSqzt?flag=';
    const res: { status: number; url: string; headers: Record<string, string>; location: string | null; body: string } = {
      status: 302,
      url: withSession(url, 'SID-123', '2600'),
      headers: { 'content-type': 'application/json', location: '/pages/x.html?sid=SID-123' },
      location: '/pages/x.html?sid=SID-123',
      body: '{"success":true}',
    };
    const out = scrubSimso(res, url, 'SID-123');
    expect(out.url).toBe(url);
    expect(out.headers).toEqual({ 'content-type': 'application/json' });
    expect(out.location).toBeNull();
    expect(out.body).toBe(res.body);
    expect(JSON.stringify(out)).not.toContain('SID-123');
  });
});

describe('withSession', () => {
  test('adds sid and _sk', () => {
    expect(withSession('https://simso.pku.edu.cn/ssapi/a', 'S1', '2600')).toBe('https://simso.pku.edu.cn/ssapi/a?sid=S1&_sk=2600');
    expect(withSession('https://simso.pku.edu.cn/ssapi/a?x=1', 'S1', '2600')).toBe('https://simso.pku.edu.cn/ssapi/a?sid=S1&_sk=2600&x=1');
  });
  test('keeps params the caller set', () => {
    expect(withSession('https://h/a?sid=mine', 'S1', 'K')).toBe('https://h/a?_sk=K&sid=mine');
  });
});

describe('login', () => {
  test('page from the hand-off Location', () => {
    expect(pageFromLocation('https://simso.pku.edu.cn/pages/index.html?page=sadEpidemicAccess.html&token=abc&_rand=1')).toBe('sadEpidemicAccess.html');
    expect(pageFromLocation(null)).toBe('sadEpiVisitorAppt.html');
  });
  test('parseLogin', () => {
    expect(parseLogin('{"success":true,"sid":"uuid2600","xh":"2600"}')).toEqual({ sid: 'uuid2600', xh: '2600' });
    expect(parseLogin('{"success":false,"errorCode":2,"msg":"token过期"}')).toBeNull();
    expect(parseLogin('<html>')).toBeNull();
  });
  test('session lost', () => {
    expect(simsoSessionLost(200, '{"success":false,"errorCode":3,"msg":"x"}')).toBe(true);
    expect(simsoSessionLost(200, '{"success":false,"errorCode":2}')).toBe(true);
    expect(simsoSessionLost(401, '')).toBe(true);
    expect(simsoSessionLost(200, '{"success":false,"errorCode":6,"msg":"尚未通过手机短信验证"}')).toBe(false);
    expect(simsoSessionLost(200, '{"success":true,"row":{}}')).toBe(false);
    expect(simsoSessionLost(200, '{"success":false,"msg":"保存失败"}')).toBe(false);
  });
});

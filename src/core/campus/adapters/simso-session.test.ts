/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { pageFromLocation, parseLogin, simsoSessionLost, simsoUrl, withSession } from './simso-session';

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

/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { loginStep, webRequestHeaders } from './mail-step';

describe('loginStep', () => {
  test('SMS page (relative Location from domainEntLogin)', () => {
    const s = loginStep('/static/login/sms/index.html?hl=zh_CN&uid=2000000001@stu.pku.edu.cn&domain=stu.pku.edu.cn&account_name=2000000001&mobile=138****1234&ruid=2600000001@stu.pku.edu.cn');
    expect(s).toEqual({ kind: 'sms', url: 'https://mailh.qiye.163.com/static/login/sms/index.html?hl=zh_CN&uid=2000000001@stu.pku.edu.cn&domain=stu.pku.edu.cn&account_name=2000000001&mobile=138****1234&ruid=2600000001@stu.pku.edu.cn', account: '2000000001', mobile: '138****1234' });
  });

  test('signed in: sid and the mail host from the jump URL', () => {
    expect(loginStep('https://mailshz.qiye.163.com/static/sirius-web/jump/index.html?sid=90KAS8m*Hu&from=login&hl=zh_CN')).toEqual({ kind: 'done', sid: '90KAS8m*Hu', host: 'mailshz.qiye.163.com' });
  });

  test('anything else is a failed login', () => {
    expect(loginStep(undefined)).toEqual({ kind: 'failed', code: null, message: null });
    expect(loginStep('https://mail.stu.pku.edu.cn/?errorType=460')).toEqual({ kind: 'failed', code: '460', message: null });
    expect(loginStep('https://evil.example.com/x?sid=1')).toEqual({ kind: 'failed', code: null, message: null });
  });

  test('the server error code and its own message (captured 2026-12-02)', () => {
    const loc = 'https://mail.stu.pku.edu.cn/?hl=zh_CN&webmailhost=mail.qiye.163.com&all_secure=1&ch=&msg=ERR.LOGIN.PASSERR&msgHl=%E8%B4%A6%E5%8F%B7%E6%88%96%E5%AF%86%E7%A0%81%E9%94%99%E8%AF%AF%EF%BC%8C%E8%AF%B7%E9%87%8D%E6%96%B0%E8%BE%93%E5%85%A5&from=bj';
    expect(loginStep(loc)).toEqual({ kind: 'failed', code: 'ERR.LOGIN.PASSERR', message: '账号或密码错误，请重新输入' });
    expect(loginStep('https://mail.stu.pku.edu.cn/?msg=ERR.LOGIN.USERNOTEXIST')).toEqual({ kind: 'failed', code: 'ERR.LOGIN.USERNOTEXIST', message: '该账号不存在，请确认账号' });
  });
});

describe('webRequestHeaders', () => {
  test('asks for JSON exactly like the web client (any other Accept gets XML back)', () => {
    expect(webRequestHeaders('application/json', { 'Content-Type': 'application/json', origin: 'x' })).toEqual({
      contentType: 'application/json;charset=UTF-8',
      headers: { origin: 'x', accept: 'application/json' },
    });
    expect(webRequestHeaders(undefined, {}).headers.accept).toBe('application/json');
  });

  test('keeps a form type and an Accept a plugin chose', () => {
    expect(webRequestHeaders('application/x-www-form-urlencoded', { accept: '*/*' })).toEqual({
      contentType: 'application/x-www-form-urlencoded',
      headers: { accept: '*/*' },
    });
  });
});

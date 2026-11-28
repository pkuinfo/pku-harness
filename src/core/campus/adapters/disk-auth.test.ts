/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { apiUrl, challengeCookie, hasTokens, loginChallenge, LOGIN_ENTRY, queryParam, refreshOk, resolveUrl, signinCallbackUrl } from './disk-auth';

describe('login entry', () => {
  test('redirect is a path, so the callback state check passes', () => {
    expect(queryParam(LOGIN_ENTRY, 'redirect')).toBe('/anyshare/');
  });

  test('login_challenge from the signin URL', () => {
    expect(loginChallenge('https://disk.pku.edu.cn/oauth2/signin?login_challenge=abc123DEF')).toBe('abc123DEF');
    expect(loginChallenge('https://disk.pku.edu.cn/oauth2/signin?x=1&login_challenge=a%2Bb')).toBe('a+b');
    expect(loginChallenge('https://disk.pku.edu.cn/anyshare/')).toBeNull();
    expect(loginChallenge('https://disk.pku.edu.cn/oauth2/signin?login_challenge=')).toBeNull();
  });

  test('challenge cookie is host-only on disk.pku.edu.cn, path /', () => {
    const c = challengeCookie('abc', 1000);
    expect(c).toMatchObject({ name: 'login_challenge', value: 'abc', domain: 'disk.pku.edu.cn', path: '/', hostOnly: true });
    expect(c.expiresAt).toBeGreaterThan(1000);
  });

  test('relative redirects resolve against the hop', () => {
    expect(resolveUrl('/oauth2/auth?x=1', 'https://disk.pku.edu.cn/anyshare/oauth2/login')).toBe('https://disk.pku.edu.cn/oauth2/auth?x=1');
    expect(resolveUrl('https://iaaa.pku.edu.cn/a', 'https://disk.pku.edu.cn/b')).toBe('https://iaaa.pku.edu.cn/a');
  });
});

describe('signinCallbackUrl', () => {
  test('IAAA convention with an encoded token', () => {
    expect(signinCallbackUrl('ab+c/d', 0.5)).toBe('https://disk.pku.edu.cn/oauth2/signin?_rand=0.5&token=ab%2Bc%2Fd');
  });
});

describe('apiUrl', () => {
  test('accepts efast paths and full URLs', () => {
    expect(apiUrl('/api/efast/v1/entry-doc-lib')).toBe('https://disk.pku.edu.cn/api/efast/v1/entry-doc-lib');
    expect(apiUrl('https://disk.pku.edu.cn/api/efast/v1/dir/list')).toBe('https://disk.pku.edu.cn/api/efast/v1/dir/list');
  });

  test('refuses other hosts, other paths and traversal', () => {
    expect(apiUrl('https://evil.example/api/efast/v1/x')).toBeNull();
    expect(apiUrl('/anyshare/oauth2/login/refreshToken')).toBeNull();
    expect(apiUrl('https://disk.pku.edu.cn.evil.com/api/efast/v1/x')).toBeNull();
    expect(apiUrl('/api/efast/v1/../../x')).toBeNull();
    expect(apiUrl('/api/efast/v1/%2e%2e/x')).toBeNull();
  });
});

describe('token checks', () => {
  test('both cookies required', () => {
    expect(hasTokens('a', 'b')).toBe(true);
    expect(hasTokens('a', null)).toBe(false);
    expect(hasTokens('', 'b')).toBe(false);
  });

  test('refresh answer', () => {
    expect(refreshOk(200, '{"code":200,"message":"ok"}')).toBe(true);
    expect(refreshOk(200, '{"code":401}')).toBe(false);
    expect(refreshOk(401, '{"code":200}')).toBe(false);
    expect(refreshOk(200, 'not json')).toBe(false);
  });
});

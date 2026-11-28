/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { stripHandoff, wyqqhSessionLost, wyqqhUrl } from './wyqqh-session';

describe('wyqqh', () => {
  test('stripHandoff drops the one-time token', () => {
    expect(stripHandoff('https://wyqqh.pku.edu.cn/index?token=abc&_rand=0.3&x=1#/a')).toBe('https://wyqqh.pku.edu.cn/index?x=1');
    expect(stripHandoff('https://wyqqh.pku.edu.cn/index?token=abc')).toBe('https://wyqqh.pku.edu.cn/index');
  });
  test('session lost on the sign-in pages', () => {
    expect(wyqqhSessionLost(200, 'https://iaaa.pku.edu.cn/iaaa/oauth.jsp?x', '')).toBe(true);
    expect(wyqqhSessionLost(401, 'https://wyqqh.pku.edu.cn/x', '')).toBe(true);
    expect(wyqqhSessionLost(200, 'https://wyqqh.pku.edu.cn/x', '<html>我的当前授权状态：同意')).toBe(false);
  });
  test('wyqqhUrl', () => {
    expect(wyqqhUrl('/', 'https://wyqqh.pku.edu.cn/home')).toBe('https://wyqqh.pku.edu.cn/home');
    expect(wyqqhUrl('/a', null)).toBe('https://wyqqh.pku.edu.cn/a');
    expect(wyqqhUrl('https://other.example/a', null)).toBeNull();
  });
});

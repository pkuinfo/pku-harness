/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { tokenFromLocation } from './portal-token';

describe('tokenFromLocation', () => {
  test('langbase callback (absolute)', () => {
    expect(tokenFromLocation('https://rec.pku.edu.cn/auth/callback?token=0123456789abcdef0123456789abcdef&_rand=0.42&closeOnExit=true&hiddenHeader=n')).toBe(
      '0123456789abcdef0123456789abcdef',
    );
  });

  test('zhixue callback (relative, token not first)', () => {
    expect(tokenFromLocation('/validate?_rand=0.1&token=abcDEF%2B1')).toBe('abcDEF+1');
  });

  test('no token, empty token, nothing', () => {
    expect(tokenFromLocation('https://portal.pku.edu.cn/portal2017/login.jsp')).toBeNull();
    expect(tokenFromLocation('https://xb.pku.edu.cn/auth/callback?token=&x=1')).toBeNull();
    expect(tokenFromLocation('https://xb.pku.edu.cn/auth/callback?mytoken=zzz')).toBeNull();
    expect(tokenFromLocation(null)).toBeNull();
  });
});

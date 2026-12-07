/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { cwfwSessionExpired } from './cwfw-session';

const URL = 'https://cwfw.pku.edu.cn/WF_CWBS/loadRolesMenu.action';

describe('cwfwSessionExpired', () => {
  test('the redirect stub an .action returns without a session', () => {
    const body = '﻿<html>\r\n<head>\r\n<script>\r\nwindow.location = "login.jsp";\r\n</script>\r\n</head>\r\n\r\n<body>\r\n</body>\r\n</html>\r\n';
    expect(cwfwSessionExpired({ url: URL, body })).toBe(true);
  });

  test('the 系统超时 page and a bounce to IAAA', () => {
    expect(cwfwSessionExpired({ url: URL, body: '<p>系统超时，请<a href="../login.html">重新登录</a></p>' })).toBe(true);
    expect(cwfwSessionExpired({ url: 'https://iaaa.pku.edu.cn/iaaa/oauth.jsp?appID=IIPF', body: '' })).toBe(true);
  });

  test('real answers are not mistaken for it', () => {
    expect(cwfwSessionExpired({ url: URL, body: '{"userContext":{"login.jsp":1}}' })).toBe(false);
    expect(cwfwSessionExpired({ url: URL, body: 'ok' })).toBe(false);
    expect(cwfwSessionExpired({ url: URL, body: `${'x'.repeat(9000)}window.location = "login.jsp"` })).toBe(false);
  });
});

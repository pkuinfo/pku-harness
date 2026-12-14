/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { cwfwSessionExpired } from './cwfw-session';

const URL = 'https://cwfw.pku.edu.cn/WF_CWBS/loadRolesMenu.action';

describe('cwfwSessionExpired', () => {
  test('the redirect stub an .action returns without a session', () => {
    const body = '﻿<html>\r\n<head>\r\n<script>\r\nwindow.location = "login.jsp";\r\n</script>\r\n</head>\r\n\r\n<body>\r\n</body>\r\n</html>\r\n';
    expect(cwfwSessionExpired({ url: URL, body })).toBe(true);
  });

  test('the 404 page an .action returns without a session (since 2026-12-14)', () => {
    const body = '<div class="font-h3">404</div><p class="title-p">抱歉，您访问的页面不存在</p><a class="back">返&nbsp;&nbsp;回</a>';
    expect(cwfwSessionExpired({ url: URL, status: 404, body })).toBe(true);
    expect(cwfwSessionExpired({ url: URL, status: 200, body })).toBe(false);
    expect(cwfwSessionExpired({ url: 'https://cwfw.pku.edu.cn/WF_CWBS/js/app.js', status: 404, body })).toBe(false);
    expect(cwfwSessionExpired({ url: URL, status: 404, body: 'Not Found' })).toBe(false);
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

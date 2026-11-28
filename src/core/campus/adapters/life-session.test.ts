/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import {
  appointmentRows,
  cancelAppointmentId,
  directoryPath,
  directorySessionLost,
  isWprocWrite,
  ownsAppointment,
  pathOn,
  repairFormError,
  repairFormFrom,
  repairListUrl,
  repairMultipart,
  repairPath,
  repairSubmitLost,
  resolveLocation,
  upgradeHttp,
  wprocPath,
  wprocSessionLost,
} from './life-session';

describe('urls', () => {
  test('http hops to known hosts are upgraded, others left alone', () => {
    expect(upgradeHttp('http://wxsp.pku.edu.cn/bxsp2020/ssoLogin.do?token=a', ['wxsp.pku.edu.cn'])).toBe('https://wxsp.pku.edu.cn/bxsp2020/ssoLogin.do?token=a');
    expect(upgradeHttp('http://evil.example/x', ['wxsp.pku.edu.cn'])).toBe('http://evil.example/x');
    expect(upgradeHttp('https://wxsp.pku.edu.cn/x', ['wxsp.pku.edu.cn'])).toBe('https://wxsp.pku.edu.cn/x');
  });
  test('locations resolve against the answering url', () => {
    expect(resolveLocation('/a/b?c=1', 'https://h.pku.edu.cn/x/y')).toBe('https://h.pku.edu.cn/a/b?c=1');
    expect(resolveLocation('z', 'https://h.pku.edu.cn/x/y?q=1')).toBe('https://h.pku.edu.cn/x/z');
    expect(resolveLocation('https://o.pku.edu.cn/', 'https://h.pku.edu.cn/')).toBe('https://o.pku.edu.cn/');
  });
  test('pathOn only accepts the origin', () => {
    expect(pathOn('/site/reservation/launch?x=1', 'https://wproc.pku.edu.cn')).toBe('/site/reservation/launch');
    expect(pathOn('https://wproc.pku.edu.cn/a#b', 'https://wproc.pku.edu.cn')).toBe('/a');
    expect(pathOn('https://other.example/site/reservation/launch', 'https://wproc.pku.edu.cn')).toBeNull();
    expect(pathOn('https://wproc.pku.edu.cn.evil.example/a', 'https://wproc.pku.edu.cn')).toBeNull();
  });
});

describe('wproc', () => {
  test('only the reservation calls are reachable', () => {
    expect(wprocPath('/site/reservation/launch')).toBe('/site/reservation/launch');
    expect(wprocPath('/site/reservation/resource-info-margin?resource_id=7')).toBe('/site/reservation/resource-info-margin');
    expect(wprocPath('/site/reservation/sign')).toBeNull();
    expect(wprocPath('/site/reservation/get-sign-qrcode')).toBeNull();
    expect(wprocPath('https://process.pku.edu.cn/site/reservation/launch')).toBeNull();
  });
  test('lost sessions: e 10042 / 100421, 401, redirect to login', () => {
    expect(wprocSessionLost(200, '{"e":10042,"m":"请登录"}')).toBe(true);
    expect(wprocSessionLost(200, '{"e":"100421"}')).toBe(true);
    expect(wprocSessionLost(401, '')).toBe(true);
    expect(wprocSessionLost(302, '', 'https://wproc.pku.edu.cn/site/login/cas-login?x')).toBe(true);
    expect(wprocSessionLost(200, '{"e":0,"m":"操作成功","d":{}}')).toBe(false);
    expect(wprocSessionLost(200, '{"e":1,"m":"该时段已约满"}')).toBe(false);
    expect(wprocSessionLost(200, 'not json')).toBe(false);
  });
  test('own bookings gate a cancel', () => {
    const rows = appointmentRows('{"e":0,"d":{"total":2,"data":[{"id":101,"hall_appointment_data_id":9},{"id":"102"}]}}');
    expect(rows).toHaveLength(2);
    expect(ownsAppointment(rows, '101')).toBe(true);
    expect(ownsAppointment(rows, '102')).toBe(true);
    expect(ownsAppointment(rows, '103')).toBe(false);
    expect(appointmentRows('{"e":0,"d":{"total":0,"data":[]}}')).toEqual([]);
    expect(appointmentRows('<html>')).toEqual([]);
  });
  test('cancel body carries appointment_id', () => {
    expect(cancelAppointmentId('appointment_id=55&data_id%5B0%5D=9')).toBe('55');
    expect(cancelAppointmentId('appointment_id=5x')).toBeNull();
    expect(cancelAppointmentId(undefined)).toBeNull();
  });
});

describe('repair', () => {
  test('only the history and submit calls are reachable', () => {
    expect(repairPath('/bxsp2020/ctrl/sheet/retrPrivateSheets.do?personId=x')).toBe('/bxsp2020/ctrl/sheet/retrPrivateSheets.do');
    expect(repairPath('/bxsp2020/ctrl/sheet/submitPersonalApply.do')).toBe('/bxsp2020/ctrl/sheet/submitPersonalApply.do');
    expect(repairPath('/bxsp2020/ctrl/sheet/getSheetInfoBySheetId.do?sheetId=1')).toBeNull();
    expect(repairPath('/bxsp2020/ctrl/sheet/acceptSheetByWorker.do')).toBeNull();
  });
  test('the history url always carries the session user, whatever the plugin sent', () => {
    const url = repairListUrl('/bxsp2020/ctrl/sheet/retrPrivateSheets.do?personId=9999999999&status=all', '2400012345');
    expect(url).toBe('https://wxsp.pku.edu.cn/bxsp2020/ctrl/sheet/retrPrivateSheets.do?personId=2400012345&status=all');
    expect(repairListUrl('/bxsp2020/ctrl/sheet/retrPrivateSheets.do', '2400012345')).toContain('personId=2400012345&status=all');
    // Smuggled duplicates are not forwarded.
    expect(repairListUrl('/x?personId=1&personId=2&status=a&personId=3', '77').match(/personId/g)).toHaveLength(1);
  });
  test('the submit form takes only the user-written fields; identity comes from the session', () => {
    const f = repairFormFrom('applyCellphone=13800000000&applyAddress=%E6%9F%90%E6%A5%BC&applyContent=%E7%81%AF%E5%9D%8F%E4%BA%86&applyPersonId=1&applyName=x');
    expect(f).toEqual({ cellphone: '13800000000', contactphone: '', address: '某楼', content: '灯坏了' });
    const parts = repairMultipart(f, '2400012345', '张三');
    expect(parts.map((p) => p.name)).toEqual(['applyResource', 'applyPersonId', 'applyName', 'applyCellphone', 'applyContactphone', 'applyAddress', 'applyContent', 'applyPicture']);
    expect(parts.find((p) => p.name === 'applyPersonId')?.value).toBe('2400012345');
    expect(parts.find((p) => p.name === 'applyName')?.value).toBe('张三');
    expect(parts.find((p) => p.name === 'applyResource')?.value).toBe('微信');
    expect(parts.filter((p) => p.name === 'applyPersonId')).toHaveLength(1);
  });
  test('form validation', () => {
    const ok = { cellphone: '13800000000', contactphone: '', address: '一教 201', content: '灯坏了' };
    expect(repairFormError(ok)).toBeNull();
    expect(repairFormError({ ...ok, cellphone: '' })).toContain('applyCellphone');
    expect(repairFormError({ ...ok, address: '' })).toContain('applyAddress');
    expect(repairFormError({ ...ok, content: '' })).toContain('applyContent');
    expect(repairFormError({ ...ok, content: '字'.repeat(200) })).toBeNull();
    expect(repairFormError({ ...ok, content: '字'.repeat(201) })).toContain('200');
  });
});

describe('directory', () => {
  test('search is reachable, the staff-only detail is not', () => {
    expect(directoryPath('/publicQuery/ctrl/common/personQuery/query.do')).toBe('/publicQuery/ctrl/common/personQuery/query.do');
    expect(directoryPath('/publicQuery/ctrl/common/personQuery/showDetail.do?seqNo=0')).toBeNull();
    expect(directoryPath('/portal2017/anything')).toBeNull();
  });
  test('lost sessions', () => {
    expect(directorySessionLost(200, '{"success":true,"rows":[]}')).toBe(false);
    expect(directorySessionLost(302, '', '/login')).toBe(true);
    expect(directorySessionLost(200, '<html><script>location="https://iaaa.pku.edu.cn/iaaa/oauth.jsp"</script>')).toBe(true);
    expect(directorySessionLost(401, '')).toBe(true);
  });
});

describe('no write replays', () => {
  test('wproc launch and cancel are writes, the list is not', () => {
    expect(isWprocWrite('/site/reservation/launch')).toBe(true);
    expect(isWprocWrite('/site/reservation/single-time-cancel')).toBe(true);
    expect(isWprocWrite('/site/reservation/my-list-time')).toBe(false);
  });
  test('repair submit: only a login redirect or page is a lost session', () => {
    expect(repairSubmitLost(401, '')).toBe(true);
    expect(repairSubmitLost(302, '', 'https://iaaa.pku.edu.cn/iaaa/oauth.jsp?appID=x')).toBe(true);
    expect(repairSubmitLost(302, '', '/bxsp2020/login.jsp')).toBe(true);
    expect(repairSubmitLost(200, '<html><title>登录</title></html>')).toBe(true);
    expect(repairSubmitLost(302, '', '/bxsp2020/ctrl/index.jsp')).toBe(false);
    expect(repairSubmitLost(200, '{"success":false}')).toBe(false);
    expect(repairSubmitLost(200, '{"success":true}')).toBe(false);
  });
});

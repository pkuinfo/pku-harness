/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { payTradeBody, unpayable, wechatDeeplink, wechatPageUrl } from './cwpay-pay';

const order = { id: 'a3e3', orderNo: '26121201454437144239', projectId: '7b06', status: 'PENDING_PAYMENT' };

describe('cwpay WeChat Pay', () => {
  test('the 支付 page’s body for WeChat in a phone browser', () => {
    expect(payTradeBody(order, '10.1.2.3, 10.9.9.9')).toEqual({
      payType: '02',
      orderNo: '26121201454437144239',
      ip: '10.1.2.3',
      schoolCode: '10001',
      dataSource: 'PAY',
      returnUrl: null,
      remarks: '',
      payerName: '',
      payerPhone: '',
      fillInInvoiceTitle: null,
      id: 'a3e3',
      projectId: '7b06',
      tradeType: 'WAP',
    });
  });

  test('only pending orders are paid', () => {
    expect(unpayable(order)).toBeNull();
    expect(unpayable({ ...order, status: 'CLOSED' })).toBe('订单状态是 CLOSED，不能付款');
    expect(unpayable(null)).toBe('收费平台没有返回这笔订单');
  });

  test('the WeChat page URL, as the 支付 page builds it; other hosts are refused', () => {
    const d = { payType: '02', mwebUrl: 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx1&package=2', redirectUrl: 'https://cwpay.pku.edu.cn/PayPreService/aliPay/x', paymentOrderNo: '2612' };
    expect(wechatPageUrl(d)).toBe('https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx1&package=2&redirect_url=https://cwpay.pku.edu.cn/PayPreService/aliPay/x?out_trade_no=2612');
    expect(wechatPageUrl({ ...d, mwebUrl: 'https://evil.example/checkmweb' })).toBeNull();
    expect(wechatPageUrl({ ...d, payType: '01' })).toBeNull();
  });

  test('the weixin:// link in WeChat’s page', () => {
    const html = `<script>var url="weixin://wap/pay?prepayid%3Dwx1&amp;package=2&amp;noncestr=3&amp;sign=4";location.href=url;</script>`;
    expect(wechatDeeplink(html)).toBe('weixin://wap/pay?prepayid%3Dwx1&package=2&noncestr=3&sign=4');
    expect(wechatDeeplink('<p>商家参数格式有误，请联系商家解决</p>')).toBeNull();
  });
});

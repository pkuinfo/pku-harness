/**
 * Paying a 收费平台 (cwpay) order with WeChat Pay straight from the app: what the mobile site's
 * 支付 page (chunk-4d635303 `goNext`) does, minus the page. Pure: unit-tested without the network.
 * Seen live 2026-12-12 with a ¥10 bath order (left unpaid; unpaid orders close after 15 minutes):
 *
 * 1. GET pay/pay/orderTrade/getOrderById/<id> → {orderNo, projectId, status PENDING_PAYMENT}
 * 2. GET pay/open/pay/payrouterref/getClientIp → "<ip>[,…]"
 * 3. POST pay/web/third/toPayOrderTrade/ (payTradeBody) → {payType "02", tradeType "WAP",
 *    mwebUrl https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?…, redirectUrl, paymentOrderNo}
 * 4. The page then navigates to mwebUrl + `&redirect_url=…`. WeChat checks the Referer: opened
 *    without one (as a link from an app is) it answers "商家参数格式有误，请联系商家解决"; with
 *    the platform's origin it answers a page holding `weixin://wap/pay?…`, which opens WeChat's
 *    own payment sheet. The harness fetches that page with the platform's Referer and opens the
 *    weixin:// link, so the user only confirms the payment in WeChat.
 */

export const CWPAY_ORIGIN = 'https://cwpay.pku.edu.cn';
/** The 支付 page's payType for 微信 (queryTradeChannel/<project>/H5 lists 01 支付宝, 02 微信). */
export const WECHAT_PAY = '02';

type Order = { id?: unknown; orderNo?: unknown; projectId?: unknown; status?: unknown };

/** goNext's body for WeChat Pay in a phone browser (not WeChat's own browser: tradeType WAP). */
export function payTradeBody(order: Order, ip: string) {
  return {
    payType: WECHAT_PAY,
    orderNo: String(order.orderNo ?? ''),
    ip: ip.split(',')[0]!.trim(),
    schoolCode: '10001',
    dataSource: 'PAY',
    returnUrl: null,
    remarks: '',
    payerName: '',
    payerPhone: '',
    fillInInvoiceTitle: null,
    id: String(order.id ?? ''),
    projectId: String(order.projectId ?? ''),
    tradeType: 'WAP',
  };
}

/** Why an order can't be paid now, or null. */
export function unpayable(order: Order | null | undefined): string | null {
  if (!order?.orderNo || !order.id) return '收费平台没有返回这笔订单';
  if (order.status != null && order.status !== 'PENDING_PAYMENT') return `订单状态是 ${String(order.status)}，不能付款`;
  return null;
}

/**
 * The URL the 支付 page opens for WeChat: mwebUrl + redirect_url (encodeURI, as the page does).
 * Only WeChat's own https host; anything else is refused.
 */
export function wechatPageUrl(d: { payType?: unknown; mwebUrl?: unknown; redirectUrl?: unknown; paymentOrderNo?: unknown } | null | undefined): string | null {
  if (!d || String(d.payType) !== WECHAT_PAY || typeof d.mwebUrl !== 'string') return null;
  if (!/^https:\/\/wx\.tenpay\.com\//.test(d.mwebUrl)) return null;
  if (typeof d.redirectUrl !== 'string' || !d.redirectUrl) return d.mwebUrl;
  return `${d.mwebUrl}&redirect_url=${encodeURI(`${d.redirectUrl}?out_trade_no=${String(d.paymentOrderNo ?? '')}`)}`;
}

/** The `weixin://wap/pay?…` link in WeChat's checkmweb page, entities decoded; null when absent. */
export function wechatDeeplink(html: string): string | null {
  const m = /weixin:\/\/wap\/pay\?[^"'\s<>\\]+/.exec(html);
  return m ? m[0].replace(/&amp;/g, '&') : null;
}

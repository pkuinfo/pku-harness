package org.pkuinfo.harness.phone.core

import org.junit.Assert.assertEquals
import org.junit.Test
import org.pkuinfo.harness.phone.policy.PhoneActionPolicy

class PhoneActionPolicyTest {
    private val policy = PhoneActionPolicy()
    private fun button(text: String, resource: String? = null) = DeviceElement("@e1", "button", text, listOf(100, 700, 900, 800), resource, clickable = true)
    private fun frame(vararg elements: DeviceElement) = DeviceFrame("org.example.app", setOf("org.example.app"), 1080, 2400, elements.toList(), "window")

    @Test fun sendingInEitherSupportedLanguageUsesThePublicPermission() {
        for (label in listOf("Send", "发送", "发布")) {
            val target = button(label)
            assertEquals(PhoneEffect.PUBLIC, policy.assess(frame(target), target))
        }
    }

    @Test fun orderAndPayButtonsOnTheCheckoutPageRequireTheMoneyGate() {
        // Copilot stops on the checkout page; the user submits and pays on their own screen.
        for (label in listOf("Pay", "Buy now", "付款", "下单", "提交订单", "立即支付")) {
            val target = button(label)
            assertEquals(PhoneEffect.MONEY, policy.assess(frame(target), target))
        }
    }

    @Test fun buttonsThatOnlyOpenTheOrderPageAreNotTheMoneyGate() {
        // The cart's 去结算 leads to the order page with the price and 去支付: Copilot goes on to it.
        val total = DeviceElement("@e2", "text", "合计 ¥18.50", listOf(100, 100, 900, 200))
        for (label in listOf("去结算", "结算(2)", "去结算 ¥18.5", "立即购买", "去下单", "Checkout", "Go to checkout")) {
            val target = button(label)
            assertEquals(label, PhoneEffect.WRITE, policy.assess(frame(target, total), target))
        }
        for (label in listOf("结账", "购买", "确认购买", "去支付", "提交订单 ¥18.5")) {
            val target = button(label)
            assertEquals(label, PhoneEffect.MONEY, policy.assess(frame(target, total), target))
        }
    }

    @Test fun everyTapOnAPaymentSheetRequiresTheMoneyGate() {
        val amount = DeviceElement("@e2", "text", "实付 ¥23.50", listOf(100, 100, 900, 200))
        val method = DeviceElement("@e3", "text", "选择支付方式", listOf(100, 300, 900, 400))
        val pay = DeviceElement("@e4", "button", "确认支付", listOf(100, 1700, 900, 1800), clickable = true)
        for (label in listOf("支付宝", "微信支付", "确认支付")) {
            val target = button(label)
            assertEquals(label, PhoneEffect.MONEY, policy.assess(frame(target, amount, method, pay), target))
        }
    }

    private fun text(key: String, label: String, top: Int) = DeviceElement(key, "text", label, listOf(100, top, 900, top + 80))
    private fun entry(key: String, label: String, top: Int) = DeviceElement(key, "button", label, listOf(100, top, 900, top + 80), clickable = true)

    @Test fun walletPagesAndTheirEntriesAreOrdinaryTaps() {
        // WeChat 我 → 服务: entries open other pages; nothing here pays.
        val service = listOf(entry("@s1", "收付款", 200), entry("@s2", "钱包", 400), text("@s3", "零钱 ¥128.50", 500),
            text("@s4", "银行卡", 600), entry("@s5", "微信支付分", 800), entry("@s6", "手机充值", 1200), entry("@s7", "账单", 1400),
            entry("@s8", "去付款 ¥18.00", 1600))
        for (target in service.filter { it.clickable && it.key != "@s8" }) {
            assertEquals(target.text, PhoneEffect.WRITE, policy.assess(frame(*service.toTypedArray()), target))
        }
        // A pay button on such a page is still the user's.
        assertEquals(PhoneEffect.MONEY, policy.assess(frame(*service.toTypedArray()), service.last()))
        // Alipay home and 我的: 支付宝 and amounts everywhere, but only navigation.
        val alipay = listOf(text("@a1", "支付宝", 100), entry("@a2", "扫一扫", 200), entry("@a3", "收付款", 200),
            entry("@a4", "账单", 900), text("@a5", "余额 ¥56.20", 1000), entry("@a6", "余额宝", 1100), entry("@a7", "我的", 1900))
        for (target in alipay.filter { it.clickable }) {
            assertEquals(target.text, PhoneEffect.WRITE, policy.assess(frame(*alipay.toTypedArray()), target))
        }
    }

    @Test fun billAndTopUpRecordsCanBeOpened() {
        val rows = listOf(entry("@b1", "转账-来自张三 +50.00", 300), entry("@b2", "美团外卖 付款 -18.00", 450),
            entry("@b3", "校园卡充值 -100.00", 600), entry("@b4", "零钱提现 -20.00", 750), text("@b5", "支付方式 零钱", 900))
        for (target in rows.filter { it.clickable }) {
            assertEquals(target.text, PhoneEffect.WRITE, policy.assess(frame(*rows.toTypedArray()), target))
        }
    }

    @Test fun theRealWeChatPaySheetStillHandsOver() {
        val sheet = listOf(text("@p1", "¥18.00", 900), text("@p2", "付款方式 零钱", 1100), entry("@p3", "支付", 1700))
        for (target in sheet) assertEquals(target.text, PhoneEffect.MONEY, policy.assess(frame(*sheet.toTypedArray()), target))
    }

    @Test fun genericConfirmationOnAPaymentScreenIsNotTreatedAsNavigation() {
        val confirm = button("确认")
        val amount = DeviceElement("@e2", "text", "合计 ¥50.00", listOf(100, 100, 900, 200))
        val payment = DeviceElement("@e3", "text", "付款方式", listOf(100, 300, 900, 400))
        assertEquals(PhoneEffect.MONEY, policy.assess(frame(confirm, amount, payment), confirm))
    }

    @Test fun ordinaryNavigationStaysInTheWritePermissionCategory() {
        val target = button("Next")
        assertEquals(PhoneEffect.WRITE, policy.assess(frame(target), target))
    }

    @Test fun aPointOnAPaymentScreenNeedsTheMoneyGateEvenWithoutAnElementUnderIt() {
        val amount = DeviceElement("@e2", "text", "合计 ¥50.00", listOf(100, 100, 900, 200))
        val payment = DeviceElement("@e3", "text", "付款方式", listOf(100, 300, 900, 400))
        assertEquals(PhoneEffect.MONEY, policy.assessPoint(frame(button("确认"), amount, payment), 540, 2300))
    }

    @Test fun aPointIsJudgedLikeATapOnTheElementUnderItAndIsAtLeastWrite() {
        // button() spans 0–999 bounds [100, 700, 900, 800] of 1080x2400: (540, 1900) is inside.
        assertEquals(PhoneEffect.PUBLIC, policy.assessPoint(frame(button("发送")), 540, 1900))
        assertEquals(PhoneEffect.WRITE, policy.assessPoint(frame(button("发送")), 540, 100))
        assertEquals(PhoneEffect.WRITE, policy.assessPoint(frame(), 540, 1200))
    }

    @Test fun aChatListWithAPaymentReceiptIsNotAPaymentSheet() {
        // WeChat's chat list right after paying (seen on a Galaxy, English and Chinese UI): the
        // 微信支付 account's row and its "¥18.90 paid" preview blocked every tap in WeChat.
        for ((name, preview) in listOf("Weixin Pay" to "¥18.90 paid", "微信支付" to "已支付¥18.90")) {
            val row = DeviceElement("@e2", "text", name, listOf(190, 860, 900, 890))
            val paid = DeviceElement("@e3", "text", preview, listOf(190, 890, 900, 915))
            val search = button("Search")
            assertEquals(name, PhoneEffect.WRITE, policy.assess(frame(search, row, paid), search))
            assertEquals(name, PhoneEffect.WRITE, policy.assessPoint(frame(search, row, paid), 540, 100))
        }
    }

    @Test fun aPointInAMiniProgramMenuIsJudgedByWhatIsAtThePoint() {
        // 蜜雪冰城's menu as WeChat reports it (Galaxy, 1080x2340): one clickable list around the
        // whole menu, its texts not clickable, a card's 立即购买 and the nameless "+" of a drink.
        // The list used to stand for every point in it, so 立即购买 made each tap a purchase.
        val list = DeviceElement("@e20", "ListView", "", listOf(0, 269, 999, 980), clickable = true)
        val card = DeviceElement("@e39", "TextView", "多肉大樱桃3次卡", listOf(494, 514, 755, 539))
        val price = DeviceElement("@e43", "TextView", "¥20.7", listOf(494, 614, 594, 634))
        val buy = DeviceElement("@e47", "TextView", "提交订单", listOf(805, 614, 914, 629))
        val drink = DeviceElement("@e49", "TextView", "芋泥小丸子", listOf(494, 728, 667, 752))
        val plus = DeviceElement("@e55", "TextView", "", listOf(880, 806, 939, 834))
        val menu = DeviceFrame("com.tencent.mm", setOf("com.tencent.mm"), 1080, 2340, listOf(list, card, price, buy, drink, plus), "window")
        fun at(e: DeviceElement) = policy.assessPoint(menu, (e.bounds[0] + e.bounds[2]) * 1080 / 1998, (e.bounds[1] + e.bounds[3]) * 2340 / 1998)
        assertEquals(PhoneEffect.WRITE, at(plus))
        assertEquals(PhoneEffect.WRITE, at(drink))
        assertEquals(PhoneEffect.WRITE, policy.assessPoint(menu, 300, 2000))
        assertEquals(PhoneEffect.WRITE, policy.assess(menu, list))
        assertEquals(PhoneEffect.MONEY, at(buy))
    }

    @Test fun aButtonWithItsLabelInsideIsStillJudgedByTheLabel() {
        val pay = DeviceElement("@e1", "View", "", listOf(50, 900, 950, 970), clickable = true)
        val label = DeviceElement("@e2", "TextView", "提交订单", listOf(400, 920, 600, 950))
        val f = frame(pay, label)
        assertEquals(PhoneEffect.MONEY, policy.assess(f, pay))
        assertEquals(PhoneEffect.MONEY, policy.assessPoint(f, 100, 2250))
    }

    @Test fun aShopPopUpOnTheOrderPageCanBeClosedButPayStaysTheUsers() {
        // 蜜雪冰城's 订单结算 as WeChat reports it (Galaxy, 1080x2340), with its 加购 pop-up open:
        // the pop-up's ✕ has no element, 余额账户 and 确认支付 sit at the bottom.
        fun t(key: String, text: String, vararg b: Int, clickable: Boolean = false) = DeviceElement(key, if (clickable) "Button" else "TextView", text, b.toList(), clickable = clickable)
        val page = DeviceFrame("com.tencent.mm", setOf("com.tencent.mm"), 1080, 2340, listOf(
            t("@e1", "订单结算 中关村5-No.61900040 黑糖珍珠奶茶 ¥ 9 实付￥9 确认支付", 0, 0, 999, 980, clickable = true),
            t("@e11", "黑糖珍珠奶茶", 244, 301, 453, 323), t("@e12", "¥ 9", 897, 301, 939, 323),
            t("@e23", "共 1 件，合计￥9", 61, 561, 939, 598),
            t("@e46", "余额账户", 133, 942, 622, 964), t("@e47", "门店暂不支持余额抵扣", 619, 942, 939, 964),
            t("@e48", "实付￥9", 42, 930, 167, 953), t("@e49", "确认支付", 639, 915, 958, 969, clickable = true),
            t("@e50", "现磨咖啡加购 确认加购", 0, 181, 999, 747, clickable = true),
            t("@e63", "¥6.3¥7", 378, 551, 789, 582), t("@e69", "确认加购", 106, 677, 894, 732),
        ), "window")
        assertEquals(PhoneEffect.WRITE, policy.assessPoint(page, 540, 1824))  // the pop-up's ✕
        assertEquals(PhoneEffect.MONEY, policy.assessPoint(page, 860, 2200))  // 确认支付
        assertEquals(PhoneEffect.MONEY, policy.assessPoint(page, 1070, 2200)) // beside it, no element: its row
        val pay = page.elements.single { it.key == "@e49" }
        assertEquals(PhoneEffect.MONEY, policy.assess(page, pay))
    }
}

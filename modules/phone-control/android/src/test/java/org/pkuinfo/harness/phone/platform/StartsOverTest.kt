package org.pkuinfo.harness.phone.platform

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StartsOverTest {
    @Test fun aWeChatMiniProgramStartsOver() {
        for (name in listOf("AppBrandUI", "AppBrandUI1", "AppBrandUI4", "AppBrandUI00", "AppBrandUI4MM", "AppBrandPreLoadingUI", "AppBrandPreLoadingUI2"))
            assertTrue(name, StartsOver.whenRecreated("com.tencent.mm.plugin.appbrand.ui.$name"))
    }

    @Test fun otherPagesDoNot() {
        assertFalse(StartsOver.whenRecreated(null))
        assertFalse(StartsOver.whenRecreated("com.tencent.mm.ui.LauncherUI"))
        // The stub WeChat uses to send a mini program to the back, and a chat opened from one.
        assertFalse(StartsOver.whenRecreated("com.tencent.mm.plugin.appbrand.ui.AppBrandUIMoveTaskToBackStubUI0"))
        assertFalse(StartsOver.whenRecreated("com.tencent.mm.ui.chatting.variants.AppBrandChattingUI1"))
        assertFalse(StartsOver.whenRecreated("com.sankuai.meituan.takeoutnew.ui.page.boot.WelcomeActivity"))
    }
}

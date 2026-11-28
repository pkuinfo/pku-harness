package org.pkuinfo.harness.phone.platform

/**
 * Pages that start over when Android recreates their activity, so they can't be moved to the
 * user's screen once they hold an order: a WeChat mini program handles only screen size, layout,
 * orientation, keyboard and UI mode changes (configChanges 0xfb0), and a phone's own screen differs
 * from Copilot's display in more than that (touchscreen, colour mode), so the move recreates it and
 * the mini program comes back on its first page with the shop, the cart and the order page gone.
 * Copilot moves such a page to the user's screen as soon as it opens and works on it there.
 */
object StartsOver {
    /**
     * WeChat's mini program pages (AppBrandUI, AppBrandUI1…4, their loading pages), read from
     * WeChat 8.0.80's manifest: each mini program runs in a task of its own under one of these.
     */
    private val MINI_PROGRAM = Regex("""com\.tencent\.mm\.plugin\.appbrand\.ui\.AppBrand(PreLoading)?UI\d*(MM)?""")

    /** True when the activity named [className] loses its page if it is recreated. */
    fun whenRecreated(className: String?): Boolean = className != null && MINI_PROGRAM.matches(className)
}

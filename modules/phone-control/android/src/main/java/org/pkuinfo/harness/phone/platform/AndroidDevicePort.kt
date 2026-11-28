package org.pkuinfo.harness.phone.platform

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.os.Bundle
import android.graphics.Bitmap
import android.hardware.display.DisplayManager
import android.os.Build
import android.view.Display
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.pkuinfo.harness.phone.core.*
import org.pkuinfo.harness.phone.platform.accessibility.AndroidScreenDriver
import org.pkuinfo.harness.phone.platform.accessibility.ScreenAccessibility
import org.pkuinfo.harness.phone.platform.display.DisplayMirror
import org.pkuinfo.harness.phone.platform.display.AgentDisplay
import org.pkuinfo.harness.phone.platform.display.LazyDisplay
import org.pkuinfo.harness.phone.platform.scope.AppAccessState
import org.pkuinfo.harness.phone.platform.screen.ActionResult
import org.pkuinfo.harness.phone.platform.screen.ScreenSnapshot
import org.pkuinfo.harness.phone.platform.screen.UiStates

/** Display.FLAG_ALWAYS_UNLOCKED (hidden API constant, stable since Android 10). */
private const val DISPLAY_FLAG_ALWAYS_UNLOCKED = 1 shl 9

/** Long side of the screenshot shown to a vision model (the preview stays at 720). */
private const val LOOK_MAX_PX = 1000.0

/** How long Copilot's hidden panel takes to leave the user's screen before a screenshot of it. */
private const val PANEL_HIDE_MS = 120L

/** How long a task brought to the front of the user's screen takes to show its windows. */
private const val FRONT_SETTLE_MS = 700L
/** Move a page that starts over to the user's screen as it opens (2026-11-28 fix); off since the in-place handover. */
private const val SETTLE_ON_OPEN = false

/**
 * Adapts internal Android mechanisms to the Harness session engine's small platform contract.
 * [onClosed] gets whether Copilot was working on the user's screen when the session closed.
 * [hidePanel] hides or shows Copilot's floating panel, for a screenshot of the user's screen.
 * [raisePanel] puts the panel back on top, above the live view of a page handed over in place.
 */
class AndroidDevicePort(
    private val context: Context,
    private val hidePanel: suspend (Boolean) -> Unit = {},
    private val raisePanel: suspend () -> Unit = {},
    private val onClosed: (onUserScreen: Boolean) -> Unit = {},
) : DevicePort {
    /**
     * What Android sees change for an app moved from Copilot's display to the user's: an app that
     * doesn't handle one of these is recreated by the move (a WeChat mini program then starts over
     * on its home page). Logged to diagnose handoffs on phones the emulator doesn't match.
     */
    private fun logConfigurationGap(displayId: Int) = runCatching {
        val displays = context.getSystemService(DisplayManager::class.java)
        val ours = displays.getDisplay(displayId) ?: return@runCatching
        val main = displays.getDisplay(Display.DEFAULT_DISPLAY) ?: return@runCatching
        val from = context.createDisplayContext(ours).resources.configuration
        val to = context.createDisplayContext(main).resources.configuration
        android.util.Log.i("CopilotHandoff", "configuration changes on handoff: 0x${Integer.toHexString(from.diff(to))} ($from -> $to)")
    }

    override suspend fun open(allowedPackages: Set<String>): DeviceSession {
        check(Build.VERSION.SDK_INT >= 31) { "Phone control requires Android 12 or newer" }
        checkNotNull(ScreenAccessibility.instance.value) { "Enable Copilot accessibility first" }
        // Looked up per use: a rebind (turned off and on again) gives a new service instance.
        val accessibility = { checkNotNull(ScreenAccessibility.instance.value) { "Copilot's accessibility service is off; it is turned back on before the next call" } }
        val helper = checkNotNull(PhonePlatform.of(context).hub.shell.value) { "Connect the phone helper first" }
        for (name in allowedPackages) check(runCatching { context.packageManager.getApplicationInfo(name, 0) }.isSuccess) { "App is not installed: $name" }
        val metrics = context.resources.displayMetrics
        val display = LazyDisplay(metrics.widthPixels, metrics.heightPixels) {
            withContext(Dispatchers.Main) { AgentDisplay(helper, metrics.widthPixels, metrics.heightPixels, metrics.densityDpi, context.getSystemService(DisplayManager::class.java)) }
        }
        val blocked = context.packageManager.getInstalledApplications(0).map { it.packageName }.toSet() - allowedPackages
        PhoneScope.state = AppAccessState(blocked = blocked + context.packageName, revision = PhoneScope.state.revision + 1)
        return object : DeviceSession {
            private var handedOver = false
            /** Starts as the session's apps; grows only through [allow] (a user grant). */
            @Volatile private var allowed: Set<String> = allowedPackages.toSet()
            private var latest: ScreenSnapshot? = null
            private var closed = false
            private val screen = AndroidScreenDriver(accessibility, helper, display, handedOver = { handedOver }, appAccess = PhoneScope.policy)

            override val settingsPackage = context.packageManager.resolveActivity(Intent(Settings.ACTION_SETTINGS), 0)?.activityInfo?.packageName

            private fun brightness(value: Bundle): DeviceBrightness {
                value.getString("error")?.let { throw PhoneException(PhoneFailure.INVALID, it) }
                check(value.containsKey("linear") && value.containsKey("percent") && value.containsKey("adaptive")) { "Invalid brightness response" }
                return DeviceBrightness(value.getInt("displayId"), value.getFloat("percent"), value.getFloat("linear"),
                    value.getFloat("minimum"), value.getFloat("maximum"), value.getBoolean("adaptive"))
            }
            override suspend fun readBrightness(): DeviceBrightness = withContext(Dispatchers.IO) {
                check(!closed) { "Device session closed" }
                brightness(checkNotNull(helper.readDeviceBrightness()) { "Device brightness is unavailable" })
            }
            override suspend fun setBrightness(percent: Float, adaptive: Boolean?): DeviceBrightnessChange = withContext(Dispatchers.IO) {
                check(!closed) { "Device session closed" }
                val value = checkNotNull(helper.setDeviceBrightness(percent, when (adaptive) { null -> -1; false -> 0; true -> 1 }))
                value.getString("error")?.let { throw PhoneException(PhoneFailure.INVALID, it) }
                DeviceBrightnessChange(brightness(checkNotNull(value.getBundle("before"))), brightness(checkNotNull(value.getBundle("after"))),
                    value.getFloat("requestedPercent"), value.getBoolean("verified"))
            }

            override suspend fun allow(packageName: String) {
                check(!closed) { "Device session closed" }
                check(runCatching { context.packageManager.getApplicationInfo(packageName, 0) }.isSuccess) { "App is not installed: $packageName" }
                allowed = allowed + packageName
                val scope = PhoneScope.state
                PhoneScope.state = scope.copy(blocked = scope.blocked - packageName, revision = scope.revision + 1)
            }

            override suspend fun isMainLocked() = context.getSystemService(KeyguardManager::class.java).isKeyguardLocked

            /**
             * Copilot's own display is created "always unlocked" when the helper may make a trusted
             * display: its apps keep running behind the lock screen, so a task goes on with the
             * screen off. Without that flag (or before the display exists and can't be checked)
             * the lock screen stops it as before.
             */
            override suspend fun isLocked(): Boolean {
                if (!isMainLocked()) return false
                // Working on the user's screen: the lock screen is on top of the app.
                if (screen.onUserScreen) return true
                val id = display.current?.displayId ?: return false
                val flags = context.getSystemService(DisplayManager::class.java).getDisplay(id)?.flags ?: return true
                return flags and DISPLAY_FLAG_ALWAYS_UNLOCKED == 0
            }

            private suspend fun scope(): Set<String?> {
                // A window whose contents aren't readable yet (mid-transition) has no known owner;
                // it is not another app. Ignore those, and give a real outsider one short moment
                // to go away (a transition between two pages of the same app) before refusing.
                fun outside(p: Set<String?>) = p.any { it != null && it !in allowed }
                var packages = screen.accessPackages().toSet()
                if (outside(packages)) {
                    kotlinx.coroutines.delay(400)
                    packages = screen.accessPackages().toSet()
                }
                if (outside(packages)) throw PhoneException(PhoneFailure.APP_SCOPE, "An app outside this session needs the user's attention")
                return packages.filterNotNull().toSet()
            }

            override suspend fun read(): DeviceFrame {
                check(!closed) { "Device session closed" }
                frontOnUserScreen()
                scope()
                val snapshot = screen.readForControl()
                val packages = scope()
                latest = snapshot
                val windows = snapshot.windows.joinToString(";") { "${it.id}:${it.layer}:${it.type}:${it.active}:${it.focused}" }
                return DeviceFrame(snapshot.packageName ?: snapshot.unreadableApp, packages, snapshot.width, snapshot.height,
                    snapshot.elements.map { e -> DeviceElement(e.ref, e.role, if (e.secret) "" else e.name, e.bounds,
                        e.resourceId, e.clickable, e.editable, e.scrollable, e.secret, UiStates.DISABLED !in e.states, e.rangeMin, e.rangeMax, e.rangeCurrent) },
                    "${display.current?.displayId}:$windows", snapshot.protected, snapshot.changedDuringRead, snapshot.opened?.onUserScreen == true)
            }

            override suspend fun perform(action: PhoneAction, target: DeviceElement?): DeviceOutcome {
                if (action !is PhoneAction.Launch) { frontOnUserScreen(); scope() }
                check(!isLocked()) { "Unlock the phone to continue" }
                val snapshotId = latest?.snapshotId
                // Only registered targets from the engine's fresh read reach these mechanisms.
                val result = when (action) {
                    is PhoneAction.Launch -> {
                        require(action.packageName in allowed)
                        screen.openApp(action.packageName, cold = action.restart)
                    }
                    is PhoneAction.SetProgress -> screen.setProgress(requireNotNull(target).key, requireNotNull(snapshotId), action.value)
                    PhoneAction.Submit -> screen.submitField(requireNotNull(target).key, requireNotNull(snapshotId))
                    PhoneAction.Tap -> screen.tapRef(requireNotNull(target).key, requireNotNull(snapshotId))
                    is PhoneAction.Type -> screen.typeText(requireNotNull(target).key, snapshotId, action.text)
                    is PhoneAction.Scroll -> screen.scroll(target?.key, snapshotId, action.forward)
                    PhoneAction.Back -> screen.back()
                    // Display pixels, already checked against the screenshot by the engine.
                    is PhoneAction.TapAt -> screen.tapXY(action.x, action.y)
                    is PhoneAction.TypeAt -> screen.typeAt(action.x, action.y, action.text)
                }
                latest = null
                return when (result) {
                    is ActionResult.Ok -> DeviceOutcome(true, result.hint, result.changed, result.verification?.wire)
                    is ActionResult.Failed -> DeviceOutcome(false, listOfNotNull(result.reason, result.hint).joinToString(" "))
                }
            }

            override suspend fun awaitChange(timeoutMs: Long) { screen.awaitChange(timeoutMs) }

            override suspend fun preview(): DevicePreview? {
                // Restoring on the user's screen: Copilot's display doesn't show the app.
                if (screen.onUserScreen) return null
                val frame = display.current?.latestFrameBitmap() ?: return null
                try {
                    val scale = minOf(1.0, 720.0 / maxOf(frame.width, frame.height))
                    val small = Bitmap.createScaledBitmap(frame, (frame.width * scale).toInt().coerceAtLeast(1), (frame.height * scale).toInt().coerceAtLeast(1), true)
                    try {
                        val bytes = ByteArrayOutputStream().use { out -> small.compress(Bitmap.CompressFormat.JPEG, 75, out); out.toByteArray() }
                        return DevicePreview(bytes, "image/jpeg", small.width, small.height)
                    } finally { if (small !== frame) small.recycle() }
                } finally { frame.recycle() }
            }

            override suspend fun lookImage(): DevicePreview? {
                val frame = (if (screen.onUserScreen) userScreenFrame() else display.current?.latestFrameBitmap()) ?: return null
                try {
                    // Larger than the preview, with labelled rulers: models place points by reading the grid.
                    val scale = minOf(1.0, LOOK_MAX_PX / maxOf(frame.width, frame.height))
                    val shot = Bitmap.createScaledBitmap(frame, (frame.width * scale).toInt().coerceAtLeast(1), (frame.height * scale).toInt().coerceAtLeast(1), true)
                        .let { scaled -> scaled.copy(Bitmap.Config.ARGB_8888, true).also { if (it !== scaled && scaled !== frame) scaled.recycle() } }
                    try {
                        ScreenshotGrid.draw(shot)
                        val bytes = ByteArrayOutputStream().use { out -> shot.compress(Bitmap.CompressFormat.JPEG, 80, out); out.toByteArray() }
                        return DevicePreview(bytes, "image/jpeg", shot.width, shot.height)
                    } finally { shot.recycle() }
                } finally { frame.recycle() }
            }

            /** The task on the user's screen: handed over, or worked on there by Copilot ([stays]). */
            private var handedTask = -1
            /**
             * [handedTask] starts over when it is moved ([StartsOver]): it went to the user's screen
             * as soon as it opened, Copilot works on it there, and it never comes back to Copilot's display.
             */
            private var stays = false
            /** Tasks already looked at by [settleOnUserScreen]: each is decided once, when it first shows up. */
            private val settled = HashSet<Int>()

            /** A screenshot of the user's screen without Copilot's panel, for the vision fallback while Copilot works there. */
            private suspend fun userScreenFrame(): Bitmap? {
                hidePanel(true)
                try {
                    // One frame for the panel to leave the picture.
                    delay(PANEL_HIDE_MS)
                    return when (val shot = accessibility().takeMainScreenshot()) {
                        is ScreenAccessibility.MainShot.Ok -> shot.bitmap
                        ScreenAccessibility.MainShot.Secure -> throw PhoneException(PhoneFailure.INVALID, "This screen blocks screenshots; use observe and tap its elements")
                        is ScreenAccessibility.MainShot.Failed -> null
                    }
                } finally { hidePanel(false) }
            }

            /**
             * On the user's screen Copilot acts on [handedTask] only while it is in front. A page the
             * app opened in a task of its own is followed; anything else on top (PKU harness after
             * Done, an app the user switched to) is put behind it again.
             */
            private suspend fun frontOnUserScreen() {
                if (!screen.onUserScreen || handedTask < 0) return
                val top = runCatching { helper.topTaskId(Display.DEFAULT_DISPLAY) }.getOrDefault(-1)
                if (top == handedTask) { runCatching { helper.setRestoreTask(handedTask) }; return }
                val owner = if (top >= 0) runCatching { helper.packageOfTask(top) }.getOrNull() else null
                if (owner != null && owner in allowed) { runCatching { helper.setRestoreTask(top) }; return }
                runCatching { helper.setRestoreTask(handedTask) }
                if (isMainLocked()) return
                if (runCatching { helper.packageOfTask(handedTask) }.getOrNull() == null)
                    throw PhoneException(PhoneFailure.INVALID, "The page Copilot was working on, on the user's screen, has been closed. Launch the app again to go on (it opens on Copilot's display, and a mini program starts from its first page).")
                val fronted = runCatching { helper.frontTask(handedTask) }.getOrDefault(false)
                android.util.Log.i("CopilotHandoff", "task $handedTask back to the front of the user's screen: $fronted")
                if (fronted) { latest = null; delay(FRONT_SETTLE_MS) }
            }

            /** Moves [moving] to the user's screen; true when Android recreated it on the way. */
            private suspend fun moveToUserScreen(moving: Int): Boolean {
                logConfigurationGap(display.get().displayId)
                val movedAt = System.currentTimeMillis()
                check(helper.moveTask(moving, Display.DEFAULT_DISPLAY)) { "Could not hand the app to the user" }
                handedTask = moving
                handedOver = true
                latest = null
                delay(HandoffRestart.SETTLE_MS)
                val log = runCatching { helper.runCommand(HandoffRestart.COMMAND)?.getString("output") }.getOrNull().orEmpty()
                return HandoffRestart.restarted(log, moving, movedAt).also {
                    if (it) android.util.Log.i("CopilotHandoff", "task $moving restarted on the user's screen")
                }
            }

            override suspend fun settleOnUserScreen(): Boolean {
                // Copilot works in the background again; a page that starts over is handed over in
                // place ([handOverInPlace]) instead of being moved to the user's screen as it opens.
                if (!SETTLE_ON_OPEN) return false
                if (closed || handedOver) return false
                val own = display.current?.displayId ?: return false
                val top = runCatching { helper.topTaskId(own) }.getOrDefault(-1)
                if (top < 0 || top in settled) return false
                if (!StartsOver.whenRecreated(runCatching { helper.topActivity(own) }.getOrNull())) return false
                val owner = runCatching { helper.packageOfTask(top) }.getOrNull()
                if (owner == null || owner !in allowed) return false
                settled += top
                // The user's screen can't show it now: it stays here and is handed over later, the old way.
                if (isMainLocked() || !context.getSystemService(android.os.PowerManager::class.java).isInteractive) {
                    android.util.Log.i("CopilotHandoff", "task $top starts over when moved, but the user's screen is locked or off: it stays on Copilot's display")
                    return false
                }
                val restarted = try { moveToUserScreen(top) } catch (error: IllegalStateException) {
                    android.util.Log.w("CopilotHandoff", "task $top could not move to the user's screen; it stays on Copilot's display", error)
                    return false
                }
                stays = true
                runCatching { helper.setRestoreTask(top) }
                screen.onUserScreen = true
                android.util.Log.i("CopilotHandoff", "task $top starts over when moved: on the user's screen from now on (restarted on the way: $restarted)")
                return true
            }

            /**
             * Hands over what is on top of Copilot's display, not only the app it opened: a WeChat mini
             * program runs in a task of its own above WeChat's, and a payment app opened by a shop is
             * its own task too. Handing over WeChat's task showed the chat from before the mini program.
             */
            override suspend fun handoff(): Boolean {
                val task = checkNotNull(screen.target.value) { "No app is open" }
                val top = runCatching { helper.topTaskId(display.get().displayId) }.getOrDefault(-1)
                val topPackage = if (top >= 0) runCatching { helper.packageOfTask(top) }.getOrNull() else null
                val moving = if (topPackage != null && PhoneScope.policy.current().denial(topPackage) == null) top else task.taskId
                if (handOverInPlace(moving)) return false
                stays = false
                settled += moving
                return moveToUserScreen(moving).also {
                    // Copilot taps it back to the page it left, on the user's screen, until endRestore;
                    // the helper takes those taps there only while this task is on top.
                    if (it) runCatching { helper.setRestoreTask(moving) }
                    screen.onUserScreen = it
                }
            }

            /** The live view of Copilot's display while a page is handed over in place; null otherwise. */
            private var mirror: DisplayMirror? = null

            /**
             * Every handoff stays on Copilot's display: the user gets it full screen, live, with their
             * touches (and the keyboard, which opens on that display) going to it ([DisplayMirror]), so
             * they get the exact page Copilot left. Moving an app to the user's screen can recreate it
             * (a WeChat mini program then starts over on its first page, see [StartsOver]).
             * False, and the app is moved as before, when the phone is locked or the page is protected
             * from capture (FLAG_SECURE draws black on Copilot's display, so the user would see nothing).
             */
            private suspend fun handOverInPlace(task: Int): Boolean {
                val own = display.current ?: return false
                if (isMainLocked()) return false
                if (runCatching { read().protected }.getOrDefault(true)) return false
                val shown = withContext(Dispatchers.Main) {
                    val view = DisplayMirror(accessibility(), helper, own)
                    if (view.show()) view.also { mirror = it } else null
                } ?: return false
                raisePanel()
                handedTask = task
                handedOver = true
                latest = null
                android.util.Log.i("CopilotHandoff", "task $task handed over in place: live view of display ${own.displayId} (${shown.showing})")
                return true
            }

            /** Ends the live view; the page is Copilot's again, on its own display. True when there was one. */
            private suspend fun endInPlace(): Boolean {
                val view = mirror ?: return false
                mirror = null
                withContext(Dispatchers.Main) { view.release() }
                handedTask = -1
                handedOver = false
                latest = null
                return true
            }

            override suspend fun endRestore() {
                // The user gets control of it in front, also after something else got on top of it.
                if (handedTask >= 0 && !isMainLocked()) runCatching { helper.setRestoreTask(handedTask); helper.frontTask(handedTask) }
                screen.onUserScreen = false
                latest = null
                runCatching { helper.setRestoreTask(-1) }
            }

            override suspend fun resume(): Boolean {
                if (endInPlace()) return false
                val task = checkNotNull(screen.target.value) { "No app is open" }
                val moving = handedTask.takeIf { it >= 0 } ?: task.taskId
                if (stays) {
                    // It would start over on its way back: it stays with the user, and Copilot goes on there.
                    runCatching { helper.setRestoreTask(moving) }
                    screen.onUserScreen = true
                    latest = null
                    return true
                }
                screen.onUserScreen = false
                runCatching { helper.setRestoreTask(-1) }
                check(helper.moveTask(moving, display.get().displayId)) { "Could not return the app to Copilot" }
                handedTask = -1
                handedOver = false
                latest = null
                return false
            }

            override suspend fun leaveUserScreen() {
                screen.onUserScreen = false
                runCatching { helper.setRestoreTask(-1) }
                handedTask = -1
                handedOver = false
                stays = false
                latest = null
            }

            override suspend fun close() {
                if (closed) return
                closed = true
                val onUserScreen = screen.onUserScreen
                PhoneScope.state = AppAccessState(available = false, revision = PhoneScope.state.revision + 1)
                runCatching { endInPlace() }
                withContext(Dispatchers.IO) {
                    runCatching { helper.setRestoreTask(-1) }
                    runCatching { helper.restoreClip() }
                    display.current?.let { runCatching { helper.finishDisplay(it.displayId, emptyArray(), emptyArray()) } }
                }
                try { withContext(Dispatchers.Main) { display.current?.release() } }
                finally { onClosed(onUserScreen) }
            }
        }
    }
}

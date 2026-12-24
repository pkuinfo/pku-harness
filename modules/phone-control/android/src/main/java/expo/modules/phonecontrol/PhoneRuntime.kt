package expo.modules.phonecontrol

import android.app.AppOpsManager
import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.os.Process
import android.util.Base64
import android.util.Log
import org.pkuinfo.harness.phone.core.*
import org.pkuinfo.harness.phone.connection.DeveloperSettings
import org.pkuinfo.harness.phone.connection.protocol.BuiltinShellStatus
import org.pkuinfo.harness.phone.connection.protocol.PairingDiscovery
import org.pkuinfo.harness.phone.connection.protocol.PermissionCommands
import org.pkuinfo.harness.phone.platform.AndroidDevicePort
import org.pkuinfo.harness.phone.core.PhoneException
import org.pkuinfo.harness.phone.core.PhoneFailure
import org.pkuinfo.harness.phone.platform.PhonePlatform
import org.pkuinfo.harness.phone.platform.accessibility.ScreenAccessibility
import org.pkuinfo.harness.phone.platform.text.ResourceTexts
import org.pkuinfo.harness.phone.platform.text.UiText
import org.pkuinfo.harness.phone.policy.PhoneActionPolicy

/** Expo-facing adapter. Session rules live in the Harness core; Android details live in DevicePort. */
object PhoneRuntime {
    private const val TAG = "CopilotRuntime"
    /** How long a window change takes to reach input dispatch, so the next tap goes through the panel. */
    private const val PANEL_SETTLE_MS = 150L
    @Volatile private var control: PhoneEngine? = null
    @Volatile private var sessionIdentity: String? = null
    @Volatile private var appContext: Context? = null

    /** Shown to the model when the service is off and can't be turned on: never "protected". */
    private const val OFF_MESSAGE = "Copilot's accessibility service is off (switched off in system settings or stopped by the system) " +
        "and could not be turned back on, so Copilot can neither read the screen nor type. This is not a protected screen. " +
        "Ask the user to turn on PKU harness in Settings > Accessibility (or reconnect the phone helper in Copilot settings), then try again."

    /**
     * Every Copilot call first checks that the accessibility service is bound and turns it back on
     * when it is not (AccessibilityParking.ensureOn); the user or the system may have switched it
     * off since the last call.
     */
    private suspend fun requireAccessibility(context: Context? = appContext) {
        val ctx = context ?: return
        if (!AccessibilityParking.ensureOn(ctx)) throw PhoneException(PhoneFailure.ACCESSIBILITY_OFF, OFF_MESSAGE)
    }

    fun initialize(context: Context) {
        appContext = context.applicationContext
        UiText.source = ResourceTexts { context.applicationContext.resources }
        PhonePlatform.of(context).shellManager.busy = { sessionIdentity != null || control?.state() != null }
        AccessibilityParking.watch(context) { sessionIdentity != null || control?.state() != null }
    }

    private fun engine(context: Context): PhoneEngine = control ?: synchronized(this) {
        control ?: PhoneEngine(AndroidDevicePort(context.applicationContext,
            hidePanel = { hidden -> kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { CopilotOverlay.current?.hide(hidden) } },
            raisePanel = { kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { CopilotOverlay.current?.raise() } },
            onClosed = { onUserScreen ->
                CopilotService.stop(context)
                // Copilot was working on the user's screen: the task goes on in the chat, so show it.
                if (onUserScreen) showHost(context)
            }), PhoneActionPolicy(), context.packageName).also { control = it }
    }

    /**
     * Brings PKU harness to the front. Started by the accessibility service when it is on: it may
     * open an activity while another app is in front, which the app itself may not.
     */
    fun showHost(context: Context) {
        val starter: Context = ScreenAccessibility.instance.value ?: context
        runCatching {
            starter.packageManager.getLaunchIntentForPackage(starter.packageName)
                ?.let { starter.startActivity(it.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
        }.onFailure { Log.w(TAG, "could not bring PKU harness to the front", it) }
    }

    fun pause(id: String, paused: Boolean) { control?.pause(id, paused) }

    fun activeId(): String? = control?.state()?.id

    fun readiness(context: Context): Map<String, Any?> {
        initialize(context)
        val platform = PhonePlatform.of(context)
        val engine = platform.shellManager.engine
        val helper = engine.status.value
        val session = control?.state()
        val resolver = context.contentResolver
        return mapOf(
            "supported" to (Build.VERSION.SDK_INT >= 31),
            // Off but able to come back (parked between tasks, or switched off while this app can
            // write the setting or the helper is connected) counts as on: every call turns it back on.
            "accessibility" to (ScreenAccessibility.instance.value != null || AccessibilityParking.canRestore(context)),
            "helper" to (platform.hub.shell.value != null),
            "helperStatus" to when (helper) {
                BuiltinShellStatus.NotPaired -> "not-paired"
                BuiltinShellStatus.WirelessDebuggingOff -> "wireless-off"
                BuiltinShellStatus.Connecting -> "connecting"
                BuiltinShellStatus.Running -> "running"
                is BuiltinShellStatus.Failed -> "failed"
            },
            "helperFailure" to (helper as? BuiltinShellStatus.Failed)?.reason?.name,
            "paired" to engine.paired,
            // Works on any network: off / waiting / ready / failed.
            "anyNetwork" to platform.shellManager.tcp.state.value.name.lowercase(),
            // Starting the helper from a computer over USB debugging, no Wi-Fi needed.
            "startCommand" to platform.shellManager.usbScript.command(),
            // Settings' "Pair device with pairing code" dialog, looked for while pairing is followed.
            "pairing" to when (engine.pairingDiscovery.value) {
                PairingDiscovery.Idle -> "idle"
                PairingDiscovery.Searching -> "searching"
                is PairingDiscovery.Found -> "found"
            },
            "pairingActive" to platform.pairing.active,
            "developerOptions" to runCatching { DeveloperSettings.developerOptions(resolver) }.getOrDefault(false),
            "wirelessDebugging" to runCatching { DeveloperSettings.wirelessDebugging(resolver) }.getOrDefault(false),
            // The helper is turning accessibility on by itself (no tap needed).
            "accessibilityAuto" to platform.recovery.accessibilityPending(),
            "locked" to context.getSystemService(KeyguardManager::class.java).isKeyguardLocked,
            "restricted" to restricted(context),
            "sessionId" to session?.id,
            "packages" to (session?.packages?.toList() ?: emptyList<String>()),
            "handedOver" to (session?.handedOver == true),
            // The app is on the user's screen and Copilot acts on it there (the user has no control yet).
            "restoring" to (session?.onUser == true),
            "paused" to (session?.paused == true),
        )
    }

    /**
     * Android 13+ blocks accessibility for apps installed from a downloaded APK ("restricted setting")
     * until the user allows it in App info. The install marks the app op as errored; allowing it
     * sets it back to allowed. Unknown on older systems or if the op can't be read: not restricted.
     */
    private fun restricted(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < 33 || ScreenAccessibility.instance.value != null || AccessibilityParking.parked(context)) return false
        val mode = runCatching {
            context.getSystemService(AppOpsManager::class.java)
                .unsafeCheckOpNoThrow("android:access_restricted_settings", Process.myUid(), context.packageName)
        }.getOrNull()
        return when (mode) {
            AppOpsManager.MODE_ERRORED -> true
            AppOpsManager.MODE_ALLOWED -> false
            // Unreadable or another mode: judge by how the app was installed.
            else -> runCatching { installedFromFile(context) }.getOrDefault(false)
        }
    }

    /** Installed from a downloaded or local APK file: the installs Android applies restricted settings to. */
    private fun installedFromFile(context: Context): Boolean {
        val source = context.packageManager.getInstallSourceInfo(context.packageName).packageSource
        return source == android.content.pm.PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE ||
            source == android.content.pm.PackageInstaller.PACKAGE_SOURCE_LOCAL_FILE
    }

    /**
     * Turn on Copilot's accessibility service through the connected helper, which runs as the
     * shell user and may change secure settings. Lifts the restricted-setting block first so the
     * system keeps the service bound. False when no helper is connected or a command fails;
     * the caller then sends the user to the system screen instead.
     */
    fun enableAccessibility(context: Context): Boolean {
        val shell = PhonePlatform.of(context).hub.shell.value ?: return false
        val pkg = context.packageName
        return runCatching {
            // Fails harmlessly on systems without the op; the settings write below is what counts.
            shell.runCommand("appops set $pkg ACCESS_RESTRICTED_SETTINGS allow")
            val current = shell.runCommand(PermissionCommands.READ_ACCESSIBILITY).getString("output")
            PermissionCommands.writeAccessibility(PermissionCommands.accessibilityList(current, pkg, true))
                .all { shell.runCommand(it).getInt("exitCode", -1) == 0 }
        }.getOrDefault(false)
    }

    suspend fun begin(context: Context, packages: List<String>): Map<String, Any?> {
        require(packages.size <= 20) { "Choose up to 20 apps" }
        val opened = AccessibilityParking.during {
            requireAccessibility(context)
            engine(context).begin(packages.toSet())
        }
        sessionIdentity = opened.id
        try { CopilotService.start(context, opened.id) }
        catch (error: Throwable) { end(context, opened.id); throw error }
        return mapOf("sessionId" to opened.id, "packages" to opened.packages.toList())
    }

    /** Called only after the user granted [packageName] in the host's prompt (copilot.requestApp). */
    suspend fun allow(context: Context, id: String, packageName: String): Map<String, Any?> {
        val state = engine(context).allow(id, packageName)
        return mapOf("sessionId" to state.id, "packages" to state.packages.toList())
    }

    suspend fun preview(context: Context, id: String): Map<String, Any?>? {
        val image = engine(context).preview(id) ?: return null
        return mapOf("uri" to "data:${image.mimeType};base64,${Base64.encodeToString(image.bytes, Base64.NO_WRAP)}",
            "width" to image.width, "height" to image.height)
    }

    suspend fun assessTap(id: String, snapshotId: String, ref: String, submit: Boolean = false): Map<String, Any?> =
        trackOperation(id, "review") { assessTarget(id, snapshotId, ref, submit) }

    private suspend fun assessTarget(id: String, snapshotId: String, ref: String, submit: Boolean): Map<String, Any?> {
        val assessment = checkNotNull(control) { "Start a phone session first" }.assess(id, snapshotId, ref, submit)
        return mapOf("effect" to wireEffect(assessment.effect), "payment" to (assessment.effect == PhoneEffect.MONEY),
            "target" to mapOf("label" to assessment.label.take(240), "context" to (assessment.packageName ?: "")))
    }

    /**
     * Copilot never blocks a tap for money: the model's instructions keep the real pay button the
     * user's. A tap that looks like paying is approved like any other tap; `payment` only tells the
     * host-side replay to stop there.
     */
    private fun wireEffect(effect: PhoneEffect) = if (effect == PhoneEffect.MONEY) "write" else effect.name.lowercase()

    /** Approval target for a point picked on a screenshot (Copilot's vision fallback). */
    suspend fun assessAt(id: String, snapshotId: String, x: Int, y: Int): Map<String, Any?> = trackOperation(id, "review") {
        val assessment = checkNotNull(control) { "Start a phone session first" }.assessPoint(id, snapshotId, x, y)
        mapOf("effect" to wireEffect(assessment.effect), "payment" to (assessment.effect == PhoneEffect.MONEY),
            "target" to mapOf("label" to assessment.label, "context" to (assessment.packageName ?: "")))
    }

    suspend fun execute(context: Context, id: String, operation: String, args: Map<String, Any?>): Map<String, Any?> =
        trackOperation(id, operation) { executeOperation(context, id, operation, args) }

    private suspend fun trackOperation(id: String, operation: String, block: suspend () -> Map<String, Any?>): Map<String, Any?> {
        val ticket = PhoneOverlayBridge.startOperation(id, operation)
        try {
            val started = android.os.SystemClock.uptimeMillis()
            var ready = started
            val result = AccessibilityParking.during {
                awaitScreen()
                requireAccessibility()
                ready = android.os.SystemClock.uptimeMillis()
                block()
            }
            // Where a slow step's time went: getting the service ready, or the operation itself.
            Log.i(TAG, "$operation: ${ready - started} ms ready, ${android.os.SystemClock.uptimeMillis() - ready} ms run")
            PhoneOverlayBridge.finishOperation(ticket, result["ok"] == false)
            return result
        } catch (error: Throwable) {
            PhoneOverlayBridge.finishOperation(ticket, true)
            throw error
        } finally {
            // The call ended while the user types in PKU harness.
            appContext?.let { AccessibilityParking.holdForHost(it) }
        }
    }

    /** True while a Copilot call waits for the phone's screen to come back on (CopilotAttention says so). */
    @Volatile var waitingForScreen = false
        private set

    /**
     * Copilot's display sleeps with the phone's own screen (the system keeps it in the main power
     * group), so with the screen off its apps stop drawing. A call then waits, up to 30 minutes, for
     * the user to turn the screen on; the lock screen is enough, since Copilot's display stays unlocked.
     */
    private suspend fun awaitScreen() {
        val ctx = appContext ?: return
        val power = ctx.getSystemService(android.os.PowerManager::class.java)
        if (power.isInteractive) return
        waitingForScreen = true
        try {
            val deadline = System.currentTimeMillis() + 30 * 60_000L
            while (!power.isInteractive) {
                if (System.currentTimeMillis() > deadline) throw PhoneException(PhoneFailure.LOCKED, "The phone's screen has been off for 30 minutes, so Copilot's display is asleep. Finish your reply and tell the user to turn the screen on and send a message to continue.")
                kotlinx.coroutines.delay(500)
            }
            // The display and its apps need a moment to draw again.
            kotlinx.coroutines.delay(1_000)
        } finally { waitingForScreen = false }
    }

    /** PKU harness came to the front or left it; leaving mid-task brings the service back (AccessibilityParking). */
    suspend fun hostVisibility(context: Context, inFront: Boolean) {
        AccessibilityParking.hostInFront.value = inFront
        if (!inFront) AccessibilityParking.typing = false
        if (sessionIdentity != null && !inFront) AccessibilityParking.releaseForHost(context)
    }

    /** PKU harness's keyboard opened or closed; while it is open mid-task the service is held off. */
    suspend fun hostTyping(context: Context, typing: Boolean) {
        AccessibilityParking.typing = typing
        if (typing && sessionIdentity != null) AccessibilityParking.holdForHost(context)
    }

    private suspend fun executeOperation(context: Context, id: String, operation: String, args: Map<String, Any?>): Map<String, Any?> {
        val engine = engine(context)
        if (operation == "observe") return wire(engine.observe(id))
        if (operation == "wait") return wire(engine.waitForChange(id, (args["timeoutMs"] as? Number)?.toLong() ?: 1_000))
        if (operation == "look") {
            // Opt-in (Copilot's "Let the AI see screenshots"); the host checks the preference and model.
            val look = engine.look(id)
            return mapOf("screen" to wire(look.observation), "image" to mapOf(
                "data" to Base64.encodeToString(look.image.bytes, Base64.NO_WRAP), "mediaType" to look.image.mimeType,
                "width" to look.image.width, "height" to look.image.height))
        }
        val snapshotId = args["snapshotId"] as? String
        val ref = args["ref"] as? String
        val action = when (operation) {
            "launch" -> PhoneAction.Launch(requireNotNull(args["packageName"] as? String) { "App package is required" }, args["restart"] == true)
            "tap" -> PhoneAction.Tap
            "submit" -> PhoneAction.Submit
            "setProgress" -> PhoneAction.SetProgress(requireNotNull(args["value"] as? Number).toFloat())
            "type" -> PhoneAction.Type(requireNotNull(args["text"] as? String) { "Text is required" })
            "scroll" -> {
                require(args["direction"] == "up" || args["direction"] == "down") { "Invalid scroll direction" }
                PhoneAction.Scroll(args["direction"] == "down")
            }
            "back" -> PhoneAction.Back
            "tapAt" -> PhoneAction.TapAt(coordinate(args["x"]), coordinate(args["y"]))
            "typeAt" -> PhoneAction.TypeAt(coordinate(args["x"]), coordinate(args["y"]), requireNotNull(args["text"] as? String) { "Text is required" })
            else -> error("Unknown phone operation")
        }
        val approval = when (action) {
            PhoneAction.Tap, PhoneAction.Submit -> engine.assess(id, requireNotNull(snapshotId), requireNotNull(ref), action == PhoneAction.Submit)
            is PhoneAction.Point -> engine.assessPoint(id, requireNotNull(snapshotId) { "A screenshot snapshot is required" }, action.x, action.y)
            else -> null
        }?.also {
            check(args["authorizedEffect"] == wireEffect(it.effect)) { "The action no longer matches its approved permission" }
        }
        val result = throughPanel(id) { engine.execute(id, action, snapshotId, ref, approval) }
        return mapOf("ok" to result.outcome.ok, "hint" to result.outcome.message,
            "changed" to result.outcome.changed, "verification" to result.outcome.verification,
            "screen" to wire(result.observation))
    }

    /**
     * Copilot's taps on the user's screen must reach the app under the floating panel, not the
     * panel: it lets touches through for the action, and takes them again afterwards so its Stop
     * and Pause buttons work while Copilot works there.
     */
    private suspend fun <T> throughPanel(id: String, block: suspend () -> T): T {
        if (control?.state()?.takeIf { it.id == id }?.onUser != true) return block()
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { CopilotOverlay.current?.passTouches(true) }
        kotlinx.coroutines.delay(PANEL_SETTLE_MS)
        try { return block() }
        finally {
            kotlinx.coroutines.withContext(kotlinx.coroutines.NonCancellable + kotlinx.coroutines.Dispatchers.Main) { CopilotOverlay.current?.passTouches(false) }
        }
    }

    suspend fun readBrightness(context: Context, id: String): Map<String, Any?> = trackOperation(id, "readBrightness") {
        brightnessWire(engine(context).readBrightness(id))
    }

    suspend fun setBrightness(context: Context, id: String, percent: Float, adaptive: Boolean?): Map<String, Any?> = trackOperation(id, "setBrightness") {
        val change = engine(context).setBrightness(id, percent, adaptive)
        mapOf("before" to brightnessWire(change.before), "after" to brightnessWire(change.after),
            "requestedPercent" to change.requestedPercent, "verified" to change.verified)
    }

    /**
     * A screenshot of the user's screen (what they see now, without Copilot's floating panel), taken
     * with the accessibility service's system screenshot API and saved to the gallery
     * (Pictures/Screenshots) through MediaStore. Needs no Copilot task; the service, parked between
     * tasks, is turned on for the shot and parked again when no task runs.
     */
    suspend fun saveScreenshot(context: Context): Map<String, Any?> {
        fun failure(code: String, message: String) = mapOf("nativeError" to mapOf("code" to code, "message" to message))
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return failure("UNSUPPORTED", "Screenshots need Android 11 or later")
        val bitmap = try {
            AccessibilityParking.during {
                requireAccessibility(context)
                val panel = CopilotOverlay.current
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { panel?.hide(true) }
                try {
                    // One frame for the panel to leave the picture.
                    if (panel != null) kotlinx.coroutines.delay(PANEL_SETTLE_MS)
                    ScreenAccessibility.instance.value?.takeMainScreenshot()
                } finally {
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) { panel?.hide(false) }
                }
            }
        } catch (e: PhoneException) {
            return failure(e.code.name, e.message ?: "Copilot's accessibility service is off")
        } finally {
            if (control?.state() == null) AccessibilityParking.park(context)
        }
        val image = when (bitmap) {
            is ScreenAccessibility.MainShot.Ok -> bitmap.bitmap
            ScreenAccessibility.MainShot.Secure -> return failure("SECURE", "The app on screen blocks screenshots")
            is ScreenAccessibility.MainShot.Failed -> return failure("FAILED", "The system could not take the screenshot (error ${bitmap.code})")
            null -> return failure("ACCESSIBILITY_OFF", OFF_MESSAGE)
        }
        return try {
            kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { GallerySaver.savePng(context, image) }
        } catch (e: Exception) {
            failure("SAVE_FAILED", "Could not save the screenshot to the gallery: ${e.message}")
        } finally {
            image.recycle()
        }
    }

    private fun brightnessWire(value: DeviceBrightness): Map<String, Any?> = mapOf(
        "displayId" to value.displayId, "percent" to value.percent, "linear" to value.linear,
        "minimum" to value.minimum, "maximum" to value.maximum, "adaptive" to value.adaptive)

    fun requestStop(id: String? = null) { (id ?: sessionIdentity)?.let { control?.requestStop(it) } }

    suspend fun end(context: Context, id: String? = null) {
        val target = id ?: sessionIdentity ?: return
        engine(context).end(target)
        if (sessionIdentity == target) sessionIdentity = null
        // Off between tasks, so keyboards don't switch to screen-reader typing (AccessibilityParking).
        if (control?.state() == null) AccessibilityParking.park(context)
    }

    /** Why the user has control (shown on the floating panel with a Done button); null after handback. */
    @Volatile var handoffNote: String? = null
        private set

    /**
     * True when the app reloaded on its way to the user's screen: Copilot then brings it back to
     * its page there, and a second call gives the user control (PhoneEngine.handoff).
     */
    suspend fun takeover(context: Context, id: String, note: String? = null): Boolean {
        leftScreen = null
        val restarted = engine(context).handoff(id)
        handoffNote = note?.trim()?.take(200)?.ifEmpty { null }
        // The user's own taps from here on are their choices (a reload brings Copilot back first).
        if (!restarted) org.pkuinfo.harness.phone.platform.accessibility.HandoffTrace.start()
        return restarted
    }

    /**
     * The screen the user left when they tapped Done, for an app that stays on the user's screen
     * (PhoneEngine.resume): PKU harness is in front by the time the agent reads it.
     */
    @Volatile private var leftScreen: Map<String, Any?>? = null

    suspend fun handback(context: Context, id: String) {
        leftScreen = engine(context).resume(id)?.let(::wire)
        handoffNote = null
    }

    /**
     * Wait until the user hands a handed-over session back (the panel's Done), it ends, or
     * [timeoutMs] passes. Lets the agent continue a task right after a payment or a login.
     */
    suspend fun awaitHandback(id: String, timeoutMs: Long): Map<String, Any?> {
        val deadline = System.currentTimeMillis() + timeoutMs.coerceIn(0, 30 * 60_000L)
        while (true) {
            val state = control?.state()?.takeIf { it.id == id } ?: run {
                org.pkuinfo.harness.phone.platform.accessibility.HandoffTrace.take()
                return mapOf("handedBack" to false, "ended" to true)
            }
            if (!state.handedOver) return buildMap {
                put("handedBack", true); put("ended", false)
                put("userActions", org.pkuinfo.harness.phone.platform.accessibility.HandoffTrace.take())
                leftScreen?.takeIf { it["sessionId"] == id }?.let { put("screen", it) }
            }
            if (System.currentTimeMillis() >= deadline) return mapOf("handedBack" to false, "ended" to false, "timedOut" to true)
            kotlinx.coroutines.delay(400)
        }
    }

    private fun coordinate(value: Any?): Int {
        val number = requireNotNull(value as? Number) { "Coordinates are required" }.toDouble()
        require(number.isFinite() && number >= 0 && number <= 100_000 && number == Math.floor(number)) { "Coordinates must be whole screenshot pixels" }
        return number.toInt()
    }

    private fun wire(snapshot: PhoneObservation): Map<String, Any?> = mapOf(
        "sessionId" to snapshot.sessionId, "snapshotId" to snapshot.snapshotId,
        // The app is on the user's screen and Copilot acts on it there; a later handoff moves nothing.
        "onUserScreen" to (control?.state()?.takeIf { it.id == snapshot.sessionId }?.onUser == true),
        "packageName" to snapshot.packageName, "width" to snapshot.width, "height" to snapshot.height,
        "protected" to snapshot.protected, "changedDuringRead" to snapshot.unstable, "handoff" to snapshot.needsUser,
        // Every screen goes to the model: only the fields that say something (a false flag, an empty
        // id or no range is left out) and the id without its package prefix. About half the tokens.
        "elements" to snapshot.targets.map { target -> target.element.let { e -> buildMap {
            put("ref", target.ref); put("role", e.role); put("text", e.text); put("bounds", e.bounds)
            e.resourceId?.substringAfter(":id/")?.takeIf { it.isNotEmpty() }?.let { put("resourceId", it) }
            if (e.clickable) put("clickable", true)
            if (e.editable) put("editable", true)
            if (e.scrollable) put("scrollable", true)
            if (e.secret) put("secret", true)
            e.rangeMin?.let { put("range", mapOf("min" to it, "max" to e.rangeMax, "current" to e.rangeCurrent)) }
        } } },
    )
}

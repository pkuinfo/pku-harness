package org.pkuinfo.harness.phone.core

/** Platform boundary for Harness phone control. No UI, Expo, or vendor-engine types cross it. */
interface DevicePort {
    suspend fun open(allowedPackages: Set<String>): DeviceSession
}

interface DeviceSession {
    /** Device setting access requires the real Settings package in the saved app scope. */
    val settingsPackage: String? get() = null
    suspend fun readBrightness(): DeviceBrightness = throw UnsupportedOperationException("Physical brightness is unavailable")
    suspend fun setBrightness(percent: Float, adaptive: Boolean?): DeviceBrightnessChange = throw UnsupportedOperationException("Physical brightness is unavailable")
    /** Widen this session's app scope by one installed app the user granted. */
    suspend fun allow(packageName: String): Unit = throw UnsupportedOperationException("This session's app scope is fixed")
    /**
     * Copilot can't act right now because of the lock screen: the phone is locked and the apps it
     * operates are affected (its own display is not one that stays unlocked).
     */
    suspend fun isLocked(): Boolean
    /** The phone's own screen is locked: steps on it (handoff, resume, brightness) need the user. */
    suspend fun isMainLocked(): Boolean = isLocked()
    suspend fun read(): DeviceFrame
    suspend fun perform(action: PhoneAction, target: DeviceElement?): DeviceOutcome
    suspend fun awaitChange(timeoutMs: Long)
    suspend fun preview(): DevicePreview?
    /** The screenshot a vision model reads for point actions; its pixel size is the coordinate space. */
    suspend fun lookImage(): DevicePreview? = preview()
    /**
     * A page that starts over when it is moved (a mini program) has come up on Copilot's display:
     * moves it to the user's screen now, before it holds anything, and reads and actions go there
     * from then on, so the later handoff moves nothing. True when it just moved.
     */
    suspend fun settleOnUserScreen(): Boolean = false
    /**
     * Puts the app on the user's screen; true when Android recreated it on the way (its page was
     * reset). Then reads and actions go to the user's screen until [endRestore], so Copilot can
     * bring the app back to the page it left.
     */
    suspend fun handoff(): Boolean
    /** Copilot is done acting on the user's screen: the user has control. */
    suspend fun endRestore() {}
    /**
     * The user is done. Takes the app back to Copilot's display; true when it stays on the user's
     * screen instead (it would start over on the way back) and Copilot goes on acting there.
     */
    suspend fun resume(): Boolean
    /** Copilot opens an app on its own display again: what is on the user's screen stays there, as the user's. */
    suspend fun leaveUserScreen() {}
    /** Return owned app tasks appropriately and release display/input resources. Idempotent. */
    suspend fun close()
}

data class DeviceElement(
    /** Opaque platform locator, retained only in the native process. */
    val key: String,
    val role: String,
    val text: String,
    val bounds: List<Int>,
    val resourceId: String? = null,
    val clickable: Boolean = false,
    val editable: Boolean = false,
    val scrollable: Boolean = false,
    val secret: Boolean = false,
    val enabled: Boolean = true,
    val rangeMin: Float? = null,
    val rangeMax: Float? = null,
    val rangeCurrent: Float? = null,
)

data class DeviceFrame(
    val packageName: String?,
    /** All application windows on the owned display; null means an unknown owner. */
    val windowPackages: Set<String?>,
    val width: Int,
    val height: Int,
    val elements: List<DeviceElement>,
    /** Includes window identity and orientation, but not observation time. */
    val revision: String,
    val protected: Boolean = false,
    val unstable: Boolean = false,
    val needsUser: Boolean = false,
)

data class DeviceOutcome(val ok: Boolean, val message: String? = null, val changed: Boolean? = null, val verification: String? = null)
data class DeviceBrightness(val displayId: Int, val percent: Float, val linear: Float, val minimum: Float, val maximum: Float, val adaptive: Boolean)
data class DeviceBrightnessChange(val before: DeviceBrightness, val after: DeviceBrightness, val requestedPercent: Float, val verified: Boolean)
data class DevicePreview(val bytes: ByteArray, val mimeType: String, val width: Int, val height: Int)

sealed interface PhoneAction {
    data class Launch(val packageName: String, val restart: Boolean = false) : PhoneAction
    data class SetProgress(val value: Float) : PhoneAction
    data object Submit : PhoneAction
    data object Tap : PhoneAction
    data class Type(val text: String) : PhoneAction
    data class Scroll(val forward: Boolean) : PhoneAction
    data object Back : PhoneAction
    /**
     * Copilot's vision fallback: a point the model picked on a screenshot, for apps whose
     * accessibility tree is empty. [x]/[y] arrive in the screenshot's pixels; the engine checks
     * them against that screenshot and hands the device display pixels ([at]).
     */
    sealed interface Point : PhoneAction {
        val x: Int
        val y: Int
        fun at(x: Int, y: Int): Point
    }
    data class TapAt(override val x: Int, override val y: Int) : Point {
        override fun at(x: Int, y: Int) = copy(x = x, y = y)
    }
    data class TypeAt(override val x: Int, override val y: Int, val text: String) : Point {
        override fun at(x: Int, y: Int) = copy(x = x, y = y)
    }
}

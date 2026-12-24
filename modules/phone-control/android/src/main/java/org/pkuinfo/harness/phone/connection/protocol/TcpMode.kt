package org.pkuinfo.harness.phone.connection.protocol

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import java.io.IOException

/** "Works on any network": whether the helper can be restarted without Wi-Fi right now. */
enum class TcpModeState {
    /** The user hasn't turned it on. */
    Off,
    /** On, but the port isn't open yet: it opens the next time Wireless debugging connects (needs Wi-Fi once after a restart). */
    Waiting,
    /** The port is open until the phone restarts. */
    Ready,
    /** This phone refused it [TcpMode.MAX_ATTEMPTS] times; not tried again until the user turns it on again. */
    Failed,
}

/** Persisted choice and progress. */
interface TcpModeStore {
    var on: Boolean
    /** Chosen once at random; 0 = not chosen yet. */
    var port: Int
    var attempts: Int
    /** USB debugging was off and [TcpMode] turned it on, so turning the mode off puts it back. */
    var openedUsbDebugging: Boolean
}

/** One authenticated connection to this phone's adbd. */
interface AdbLink {
    fun exec(command: String): String
    /** Opens an adbd service (`tcpip:…`, `usb:`) and reads its reply; adbd restarts right after. */
    fun service(name: String): String
}

/**
 * adbd's classic TCP mode (`adb tcpip <port>`), so the helper can be restarted on mobile data.
 *
 * Android only runs Wireless debugging while on Wi-Fi. A port opened with `tcpip:` stays open without
 * Wi-Fi until the phone restarts, as long as USB debugging is on (AdbService stops adbd when both are
 * off). Observed on Android 17 (API 37), 2026-12-23:
 * - the shell can't set `service.adb.tcp.port` or `service.adb.listen_addrs`, so only adbd itself can
 *   open the port, and it can't be limited to loopback. The port is random and adbd still only lets in
 *   approved keys (AUTH), here the one paired through Wireless debugging;
 * - `tcpip:` restarts adbd, which kills everything adbd started, setsid or not (init kills its cgroup).
 *   The helper dies with it, so the port is opened before starting the helper, or while no task runs.
 */
class TcpMode(
    private val store: TcpModeStore,
    /** Something accepts connections on this phone's loopback port. */
    private val probe: (Int) -> Boolean,
    private val randomPort: () -> Int = { PORTS.random() },
    private val openTimeoutMs: Long = 10_000,
    private val pollMs: Long = 250,
    private val usbSettleMs: Long = 1_500,
) {
    /** Held while adbd is being restarted: nobody else should look for its ports meanwhile. */
    val lock = Mutex()

    private val _state = MutableStateFlow(
        when {
            !store.on -> TcpModeState.Off
            store.attempts >= MAX_ATTEMPTS -> TcpModeState.Failed
            else -> TcpModeState.Waiting
        },
    )
    val state: StateFlow<TcpModeState> = _state.asStateFlow()

    val on: Boolean get() = store.on

    /** The port to try first; null while the mode is off. */
    val port: Int? get() = store.port.takeIf { store.on && it > 0 }

    /** The port answers now. Blocking. */
    fun ready(): Boolean {
        val p = port ?: return false
        val open = probe(p)
        if (open) _state.value = TcpModeState.Ready
        else if (_state.value == TcpModeState.Ready) _state.value = TcpModeState.Waiting
        return open
    }

    /** A connection to adbd was made through [connectedPort]. */
    fun connected(connectedPort: Int) {
        if (connectedPort == port) _state.value = TcpModeState.Ready
    }

    /** The user turned it on: start over, whatever failed before. */
    fun turnOn() {
        if (store.port !in PORTS) store.port = randomPort()
        store.attempts = 0
        store.on = true
        _state.value = TcpModeState.Waiting
    }

    /** Worth opening the port over a connection made through [connectedPort]. */
    fun wantsArming(connectedPort: Int): Boolean = port != null && connectedPort != port && _state.value != TcpModeState.Failed

    /**
     * Opens the port over a Wireless debugging connection. adbd restarts, so [link] is dead afterwards.
     * True once the port answers; false when it didn't (up to [MAX_ATTEMPTS] tries in total).
     */
    suspend fun arm(link: AdbLink): Boolean {
        val p = port ?: return false
        store.attempts++
        try {
            if (link.exec(READ_USB_DEBUGGING).trim() != "1") {
                store.openedUsbDebugging = true
                link.exec("settings put global adb_enabled 1")
                // The system may rebuild the USB connection now and restart adbd by itself.
                delay(usbSettleMs)
            }
            link.service("tcpip:$p")
        } catch (e: CancellationException) {
            throw e
        } catch (_: IOException) {
            // Restarting adbd can cut the reply short: whether the port opens decides.
        }
        var waited = 0L
        while (waited <= openTimeoutMs) {
            if (probe(p)) {
                store.attempts = 0
                _state.value = TcpModeState.Ready
                return true
            }
            delay(pollMs)
            waited += pollMs
        }
        _state.value = if (store.attempts >= MAX_ATTEMPTS) TcpModeState.Failed else TcpModeState.Waiting
        return false
    }

    /**
     * Turns the mode off and closes the port over [link] (null: the port isn't open, nothing to close).
     * True when USB debugging was off before the mode turned it on: the caller turns it off again, after
     * this, because adbd stops with it and has to close the port first.
     */
    fun turnOff(link: AdbLink?): Boolean {
        store.on = false
        store.attempts = 0
        _state.value = TcpModeState.Off
        val restore = store.openedUsbDebugging
        store.openedUsbDebugging = false
        try {
            link?.service("usb:")
        } catch (_: IOException) {
            // adbd restarts on `usb:`; the reply may be cut short.
        }
        return restore
    }

    companion object {
        /** Below Android's ephemeral range (32768+), so it never collides with Wireless debugging's own port. */
        val PORTS = 20_000..29_999
        const val MAX_ATTEMPTS = 3
        const val READ_USB_DEBUGGING = "settings get global adb_enabled"
    }
}

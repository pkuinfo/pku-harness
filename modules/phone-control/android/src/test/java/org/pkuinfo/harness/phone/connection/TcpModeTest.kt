package org.pkuinfo.harness.phone.connection

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.pkuinfo.harness.phone.connection.protocol.AdbLink
import org.pkuinfo.harness.phone.connection.protocol.TcpMode
import org.pkuinfo.harness.phone.connection.protocol.TcpModeState
import org.pkuinfo.harness.phone.connection.protocol.TcpModeStore
import java.io.IOException

class TcpModeTest {
    private class Store : TcpModeStore {
        override var on = false
        override var port = 0
        override var attempts = 0
        override var openedUsbDebugging = false
    }

    /** adbd: `tcpip:` opens the port (unless it refuses), `usb:` closes it. */
    private class Phone(var usbDebugging: Boolean = true, val refuses: Boolean = false, val cutsReply: Boolean = false) : AdbLink {
        var open: Int? = null
        val log = mutableListOf<String>()
        override fun exec(command: String): String {
            log += command
            if (command == "settings put global adb_enabled 1") usbDebugging = true
            if (command == "settings put global adb_enabled 0") usbDebugging = false
            return if (command == TcpMode.READ_USB_DEBUGGING) (if (usbDebugging) "1\n" else "0\n") else ""
        }
        override fun service(name: String): String {
            log += name
            open = if (refuses || !name.startsWith("tcpip:")) null else name.removePrefix("tcpip:").toInt()
            if (cutsReply) throw IOException("closed")
            return "restarting"
        }
    }

    private fun mode(store: Store, phone: Phone) =
        TcpMode(store, { it == phone.open }, randomPort = { 23456 }, openTimeoutMs = 20, pollMs = 5, usbSettleMs = 0)

    @Test fun `off until the user turns it on`() {
        val m = mode(Store(), Phone())
        assertEquals(TcpModeState.Off, m.state.value)
        assertNull(m.port)
        assertFalse(m.wantsArming(40000))
        assertFalse(m.ready())
    }

    @Test fun `opens the port and turns USB debugging on first`() = runBlocking {
        val store = Store(); val phone = Phone(usbDebugging = false); val m = mode(store, phone)
        m.turnOn()
        assertEquals(TcpModeState.Waiting, m.state.value)
        assertTrue(m.wantsArming(40000))
        assertTrue(m.arm(phone))
        assertEquals(TcpModeState.Ready, m.state.value)
        assertEquals(listOf(TcpMode.READ_USB_DEBUGGING, "settings put global adb_enabled 1", "tcpip:23456"), phone.log)
        assertTrue(store.openedUsbDebugging)
        assertFalse("already connected through it", m.wantsArming(23456))
    }

    @Test fun `a reply cut short by the restart still counts when the port opens`() = runBlocking {
        val m = mode(Store(), Phone(cutsReply = true).also { phone = it }); m.turnOn()
        assertTrue(m.arm(phone))
    }
    private lateinit var phone: Phone

    @Test fun `gives up after three refusals until turned on again`() = runBlocking {
        val store = Store(); val phone = Phone(refuses = true); val m = mode(store, phone)
        m.turnOn()
        repeat(2) { assertFalse(m.arm(phone)); assertEquals(TcpModeState.Waiting, m.state.value) }
        assertFalse(m.arm(phone))
        assertEquals(TcpModeState.Failed, m.state.value)
        assertFalse(m.wantsArming(40000))
        assertEquals("survives the app restarting", TcpModeState.Failed, mode(store, phone).state.value)
        m.turnOn()
        assertTrue(m.wantsArming(40000))
    }

    @Test fun `a phone restart closes the port and it waits for the next connection`() = runBlocking {
        val store = Store(); val phone = Phone(); val m = mode(store, phone)
        m.turnOn(); m.arm(phone)
        phone.open = null
        assertFalse(m.ready())
        assertEquals(TcpModeState.Waiting, m.state.value)
        assertEquals("the same port again", 23456, m.port)
    }

    @Test fun `ready as soon as a connection goes through the port`() = runBlocking {
        val store = Store(); val phone = Phone(); mode(store, phone).apply { turnOn(); arm(phone) }
        val afterAppRestart = mode(store, phone)
        assertEquals(TcpModeState.Waiting, afterAppRestart.state.value)
        afterAppRestart.connected(40000)
        assertEquals(TcpModeState.Waiting, afterAppRestart.state.value)
        afterAppRestart.connected(23456)
        assertEquals(TcpModeState.Ready, afterAppRestart.state.value)
    }

    @Test fun `turning it off closes the port and leaves USB debugging to the caller`() = runBlocking {
        val store = Store(); val phone = Phone(usbDebugging = false); val m = mode(store, phone)
        m.turnOn(); m.arm(phone); phone.log.clear()
        assertTrue(m.turnOff(phone))
        assertEquals("the port closes while adbd still runs", listOf("usb:"), phone.log)
        assertNull(phone.open)
        assertEquals(TcpModeState.Off, m.state.value)
        assertNull(m.port)
        assertFalse("only once", m.turnOff(null))
    }

    @Test fun `USB debugging the user had on is left alone`() = runBlocking {
        val phone = Phone(usbDebugging = true); val m = mode(Store(), phone)
        m.turnOn(); m.arm(phone); phone.log.clear()
        assertFalse(m.turnOff(phone))
        assertEquals(listOf("usb:"), phone.log)
        assertTrue(phone.usbDebugging)
    }
}

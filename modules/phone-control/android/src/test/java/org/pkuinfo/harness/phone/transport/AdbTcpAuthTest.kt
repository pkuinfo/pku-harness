package org.pkuinfo.harness.phone.transport

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.pkuinfo.harness.phone.transport.adb.AdbConnectPort
import org.pkuinfo.harness.phone.transport.adb.AdbConnection
import org.pkuinfo.harness.phone.transport.adb.AdbConnectionException
import org.pkuinfo.harness.phone.transport.adb.AdbIdentity
import org.pkuinfo.harness.phone.transport.adb.AdbMessage
import org.pkuinfo.harness.phone.transport.adb.AdbServiceFinder
import org.pkuinfo.harness.phone.transport.adb.AdbTls
import org.pkuinfo.harness.phone.transport.adb.KeyingMaterialExporter
import org.pkuinfo.harness.phone.transport.adb.PortCache
import java.io.DataInputStream
import java.math.BigInteger
import java.net.InetAddress
import java.net.ServerSocket
import kotlin.concurrent.thread

class AdbTcpAuthTest {
    private val paired = AdbIdentity.generate("paired")

    private fun tls(id: AdbIdentity) = AdbTls(id, KeyingMaterialExporter { _, _, _ -> error("no TLS here") })

    /** adbd on a `tcpip:` port: AUTH with a token, then CNXN for the paired key and another AUTH for any other. */
    private fun adbd(block: (Int) -> Unit) = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
        val t = thread(isDaemon = true) {
            runCatching {
                server.accept().use { s ->
                    val input = DataInputStream(s.getInputStream())
                    assertEquals(AdbMessage.CNXN, AdbMessage.read(input)!!.command)
                    val token = ByteArray(20) { (it * 7).toByte() }
                    s.getOutputStream().write(AdbMessage(AdbMessage.AUTH, AdbMessage.AUTH_TOKEN, 0, token).encode())
                    val sig = AdbMessage.read(input)!!
                    val ok = sig.command == AdbMessage.AUTH && sig.arg0 == AdbMessage.AUTH_SIGNATURE && verifies(sig.data, token)
                    val reply = if (ok) AdbMessage(AdbMessage.CNXN, AdbMessage.VERSION, 4096, "device::x\u0000".toByteArray())
                    else AdbMessage(AdbMessage.AUTH, AdbMessage.AUTH_TOKEN, 0, token)
                    s.getOutputStream().write(reply.encode())
                    AdbMessage.read(input)
                }
            }
        }
        block(server.localPort)
        t.join(2_000)
    }

    /** RSA_verify(NID_sha1, token, …) done by hand, independent of the signing code. */
    private fun verifies(sig: ByteArray, token: ByteArray): Boolean {
        val m = BigInteger(1, sig).modPow(paired.publicKey.publicExponent, paired.publicKey.modulus).toString(16).padStart(512, '0')
        val digest = "3021300906052b0e03021a05000414" + token.joinToString("") { "%02x".format(it) }
        return m == "0001" + "ff".repeat(256 - 3 - digest.length / 2) + "00" + digest
    }

    @Test fun `the paired key signs in without TLS`() = adbd { port ->
        AdbConnection.open("127.0.0.1", port, tls(paired), 2_000).use { assertEquals("device::x", it.banner) }
    }

    @Test fun `another key is refused and no key is offered`() = adbd { port ->
        val e = assertThrows(AdbConnectionException::class.java) { AdbConnection.open("127.0.0.1", port, tls(AdbIdentity.generate("other")), 2_000) }
        assertEquals(AdbConnectionException.Reason.UNAUTHORIZED, e.reason)
    }

    private class Cache(var port: Int?) : PortCache {
        override fun load() = port
        override fun save(port: Int) { this.port = port }
    }
    private val noMdns = object : AdbServiceFinder { override suspend fun findPorts(serviceType: String, timeoutMs: Long) = emptyList<Int>() }

    @Test fun `the TCP port is tried first and never replaces the cached wireless port`() = runBlocking {
        val cache = Cache(40001); val tried = mutableListOf<Int>()
        AdbConnectPort({ null }, noMdns, cache, fixed = { 23456 }).connect { _, p -> tried += p }
        assertEquals(listOf(23456), tried)
        assertEquals(40001, cache.port)
    }

    @Test fun `a closed TCP port falls back to wireless debugging`() = runBlocking {
        val cache = Cache(40001); val tried = mutableListOf<Int>()
        AdbConnectPort({ null }, noMdns, cache, fixed = { 23456 }).connect { _, p ->
            tried += p
            if (p == 23456) throw AdbConnectionException(AdbConnectionException.Reason.CONNECT_FAILED, "closed")
        }
        assertEquals(listOf(23456, 40001), tried)
    }
}

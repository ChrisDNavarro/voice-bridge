package io.github.chrisdnavarro.voicebridge

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TailscaleHostTest {
    @Test
    fun allowsTailscaleRange() {
        for (h in listOf("100.64.0.1", "100.101.102.103", "100.127.255.255", " 100.100.100.100 ")) {
            assertTrue(h, TailscaleHost.isAllowed(h))
        }
    }

    @Test
    fun allowsMagicDnsNames() {
        for (h in listOf("msi.tail1234.ts.net", "MSI.Tail1234.TS.NET", "my-pc.example.ts.net")) {
            assertTrue(h, TailscaleHost.isAllowed(h))
        }
    }

    @Test
    fun rejectsEverythingElse() {
        val bad = listOf(
            "", "  ", "100.63.255.255", "100.128.0.1", "10.0.0.5", "192.168.1.10", "127.0.0.1", "0.0.0.0",
            "100.101.102", "100.101.102.103.4", "100.101.102.256", "1000.1.1.1", "example.com", "ts.net",
            "evil.ts.net.example.com", "-bad.ts.net", "a..ts.net", "100.101.102.103:8765", "http://100.101.102.103",
        )
        for (h in bad) assertFalse(h, TailscaleHost.isAllowed(h))
    }

    @Test
    fun explainsProblems() {
        assertNotNull(TailscaleHost.problem(""))
        assertNotNull(TailscaleHost.problem("192.168.1.10"))
        assertNull(TailscaleHost.problem("100.101.102.103"))
    }

    @Test
    fun checksPorts() {
        assertNull(TailscaleHost.portProblem("8765"))
        assertNull(TailscaleHost.portProblem("1"))
        assertNull(TailscaleHost.portProblem("65535"))
        for (p in listOf("", "0", "65536", "abc", "-1")) assertNotNull(p, TailscaleHost.portProblem(p))
    }
}

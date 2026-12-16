package io.github.chrisdnavarro.voicebridge

import kotlinx.coroutines.runBlocking
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/** Runs BridgeClient against a fake bridge (MockWebServer). */
class BridgeClientTest {
    private lateinit var server: MockWebServer
    private val token = "t".repeat(43)

    // The fake server is on localhost, so allow any host in these tests.
    private fun client(answerTimeoutMs: Long = 5_000) =
        BridgeClient(answerTimeoutMs = answerTimeoutMs, checkTimeoutMs = 5_000, allowHost = { true })

    @Before
    fun start() {
        server = MockWebServer().apply { start() }
    }

    @After
    fun stop() {
        server.shutdown()
    }

    /** Server side of a fake bridge. Like the real one (ws), it answers the client's close. */
    private open inner class FakeBridge : WebSocketListener() {
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
        }
    }

    private fun bridge(onAsk: (WebSocket, JSONObject) -> Unit) {
        server.enqueue(MockResponse().withWebSocketUpgrade(object : FakeBridge() {
            override fun onMessage(webSocket: WebSocket, text: String) = onAsk(webSocket, JSONObject(text))
        }))
    }

    private fun ask(c: BridgeClient = client()) = runBlocking {
        c.ask(server.hostName, server.port, token, "hello", id = "q1")
    }

    @Test
    fun sendsTokenAndSpokenAskAndReturnsAnswer() {
        bridge { ws, msg ->
            ws.send("""{"type":"reply","id":"${msg.getString("id")}","text":"hi back","sessionId":"s1","durationMs":42}""")
        }
        assertEquals(AskResult.Answer("hi back", "s1", 42), ask())

        val req = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("Bearer $token", req.getHeader("Authorization"))
    }

    @Test
    fun askFrameCarriesSpokenFlag() {
        var seen: JSONObject? = null
        bridge { ws, msg ->
            seen = msg
            ws.send("""{"type":"reply","id":"q1","text":"ok","sessionId":"s","durationMs":1}""")
        }
        ask()
        assertEquals(true, seen!!.getBoolean("spoken"))
        assertEquals("hello", seen!!.getString("text"))
    }

    @Test
    fun deliversApprovalsWhileWaitingThenTheAnswer() {
        bridge { ws, _ ->
            ws.send("""{"type":"approval","id":"q1","approvalId":"a1","text":"Claude wants to edit x.ts. Approve or deny?","timeoutMs":60000}""")
            ws.send("""{"type":"reply","id":"q1","text":"done","sessionId":"s","durationMs":1}""")
        }
        val seen = mutableListOf<String>()
        val r = runBlocking {
            client().ask(server.hostName, server.port, token, "hello", id = "q1") { seen += it.approvalId }
        }
        assertEquals(listOf("a1"), seen)
        assertEquals("done", (r as AskResult.Answer).text)
    }

    @Test
    fun ignoresRepliesForOtherIds() {
        bridge { ws, _ ->
            ws.send("""{"type":"reply","id":"someone-else","text":"wrong","sessionId":"s","durationMs":1}""")
            ws.send("""{"type":"reply","id":"q1","text":"right","sessionId":"s","durationMs":1}""")
        }
        assertEquals("right", (ask() as AskResult.Answer).text)
    }

    @Test
    fun wrongTokenIsReported() {
        server.enqueue(MockResponse().setResponseCode(401))
        val r = ask() as AskResult.Failed
        assertEquals(FailureKind.TOKEN_REJECTED, r.kind)
    }

    @Test
    fun busyIsReported() {
        bridge { ws, _ -> ws.send("""{"type":"error","id":"q1","message":"Busy: the session is still answering."}""") }
        assertEquals(FailureKind.BUSY, (ask() as AskResult.Failed).kind)
    }

    @Test
    fun otherErrorsAreBridgeErrors() {
        bridge { ws, _ -> ws.send("""{"type":"error","id":"q1","message":"Claude request failed: boom"}""") }
        val r = ask() as AskResult.Failed
        assertEquals(FailureKind.BRIDGE_ERROR, r.kind)
        assertTrue(r.detail.contains("boom"))
    }

    @Test
    fun closedWithoutReplyIsAnError() {
        bridge { ws, _ -> ws.close(1001, "shutting down") }
        assertEquals(FailureKind.BRIDGE_ERROR, (ask() as AskResult.Failed).kind)
    }

    @Test
    fun noAnswerTimesOut() {
        bridge { _, _ -> /* never answers */ }
        assertEquals(FailureKind.TIMED_OUT, (ask(client(answerTimeoutMs = 500)) as AskResult.Failed).kind)
    }

    @Test
    fun unreachableBridgeIsReported() {
        val port = server.port
        server.shutdown()
        val r = runBlocking { client().ask("127.0.0.1", port, token, "hello") } as AskResult.Failed
        assertEquals(FailureKind.UNREACHABLE, r.kind)
    }

    @Test
    fun nonTailscaleHostIsRefusedWithoutConnecting() {
        val strict = BridgeClient()
        val r = runBlocking { strict.ask("192.168.1.10", 8765, token, "hello") } as AskResult.Failed
        assertEquals(FailureKind.NOT_ALLOWED, r.kind)
        assertEquals(ConnectionCheck.NOT_ALLOWED, runBlocking { strict.check("example.com", 8765, token) })
        assertEquals(0, server.requestCount)
    }

    @Test
    fun connectionCheck() {
        server.enqueue(MockResponse().withWebSocketUpgrade(object : FakeBridge() {
            override fun onOpen(webSocket: WebSocket, response: Response) = Unit
        }))
        assertEquals(ConnectionCheck.OK, runBlocking { client().check(server.hostName, server.port, token) })

        server.enqueue(MockResponse().setResponseCode(401))
        assertEquals(ConnectionCheck.TOKEN_REJECTED, runBlocking { client().check(server.hostName, server.port, token) })
    }
}

package io.github.chrisdnavarro.voicebridge

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test
    fun askIsSpokenJson() {
        val o = JSONObject(Protocol.ask("id-1", "what changed today?"))
        assertEquals("ask", o.getString("type"))
        assertEquals("id-1", o.getString("id"))
        assertEquals("what changed today?", o.getString("text"))
        assertEquals(true, o.getBoolean("spoken"))
    }

    @Test
    fun askEscapesQuotesAndNewlines() {
        val o = JSONObject(Protocol.ask("x", "say \"hi\"\nthen stop"))
        assertEquals("say \"hi\"\nthen stop", o.getString("text"))
    }

    @Test
    fun parsesReply() {
        val m = Protocol.parse("""{"type":"reply","id":"a","text":"hello","sessionId":"s1","durationMs":1234}""")
        assertEquals(ServerMessage.Reply("a", "hello", "s1", 1234), m)
    }

    @Test
    fun parsesReplyTarget() {
        val m = Protocol.parse(
            """{"type":"reply","id":"a","text":"ok","sessionId":"","durationMs":5,"target":{"kind":"session","display":"byte battle · physics"}}""",
        )
        assertEquals(ServerMessage.Reply("a", "ok", "", 5, "byte battle · physics"), m)
        val blank = Protocol.parse("""{"type":"reply","id":"a","text":"ok","target":{"kind":"chat"}}""")
        assertEquals(null, (blank as ServerMessage.Reply).target)
    }

    @Test
    fun parsesApproval() {
        val m = Protocol.parse(
            """{"type":"approval","id":"q1","approvalId":"a1","text":"Claude wants to edit x.ts. Approve or deny?","timeoutMs":60000}""",
        )
        assertEquals(ServerMessage.Approval("q1", "a1", "Claude wants to edit x.ts. Approve or deny?", 60_000), m)
        assertEquals(ServerMessage.Unknown("""{"type":"approval","id":"q1"}"""), Protocol.parse("""{"type":"approval","id":"q1"}"""))
    }

    @Test
    fun parsesErrorWithAndWithoutId() {
        assertEquals(ServerMessage.Error("a", "Busy: wait"), Protocol.parse("""{"type":"error","id":"a","message":"Busy: wait"}"""))
        assertEquals(ServerMessage.Error(null, "bad"), Protocol.parse("""{"type":"error","id":null,"message":"bad"}"""))
        assertEquals(ServerMessage.Error(null, "Unknown error"), Protocol.parse("""{"type":"error"}"""))
    }

    @Test
    fun unknownForJunk() {
        for (raw in listOf("", "not json", "[]", """{"type":"pong"}""", """{"type":"reply","text":"no id"}""", """{"type":"reply","id":"a"}""")) {
            assertTrue(raw, Protocol.parse(raw) is ServerMessage.Unknown)
        }
    }
}

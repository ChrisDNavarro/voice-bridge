package io.github.chrisdnavarro.voicebridge

import org.json.JSONException
import org.json.JSONObject

/** Messages the bridge sends back. See bridge/README.md, "Protocol". */
sealed interface ServerMessage {
    /** [target] is where the next question goes, e.g. "byte battle · physics" or "Chat" (M3; null from older bridges). */
    data class Reply(
        val id: String,
        val text: String,
        val sessionId: String,
        val durationMs: Long,
        val target: String? = null,
    ) : ServerMessage
    data class Error(val id: String?, val message: String) : ServerMessage
    /** M4: Claude wants to act. Speak [text], then send the spoken answer as an ordinary ask. */
    data class Approval(val id: String, val approvalId: String, val text: String, val timeoutMs: Long) : ServerMessage
    data class Unknown(val raw: String) : ServerMessage
}

object Protocol {
    /** An `ask` from the phone. Always `spoken`, so Claude answers in a speakable way. */
    fun ask(id: String, text: String): String =
        JSONObject()
            .put("type", "ask")
            .put("id", id)
            .put("text", text)
            .put("spoken", true)
            .toString()

    /** Parses one frame from the bridge. Never throws. */
    fun parse(raw: String): ServerMessage {
        val obj = try {
            JSONObject(raw)
        } catch (e: JSONException) {
            return ServerMessage.Unknown(raw)
        }
        return when (obj.optString("type")) {
            "reply" -> {
                val id = obj.optString("id")
                if (id.isEmpty() || !obj.has("text")) {
                    ServerMessage.Unknown(raw)
                } else {
                    ServerMessage.Reply(
                        id = id,
                        text = obj.optString("text"),
                        sessionId = obj.optString("sessionId"),
                        durationMs = obj.optLong("durationMs"),
                        target = obj.optJSONObject("target")?.optString("display")?.takeIf { it.isNotBlank() },
                    )
                }
            }
            "approval" -> {
                val text = obj.optString("text")
                if (text.isBlank()) ServerMessage.Unknown(raw)
                else ServerMessage.Approval(
                    id = obj.optString("id"),
                    approvalId = obj.optString("approvalId"),
                    text = text,
                    timeoutMs = obj.optLong("timeoutMs", 60_000L),
                )
            }
            "error" -> ServerMessage.Error(
                id = if (obj.isNull("id")) null else obj.optString("id"),
                message = obj.optString("message").ifEmpty { "Unknown error" },
            )
            else -> ServerMessage.Unknown(raw)
        }
    }
}

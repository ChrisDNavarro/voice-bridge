package io.github.chrisdnavarro.voicebridge

import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume

/** Outcome of one question. */
sealed interface AskResult {
    data class Answer(val text: String, val sessionId: String, val durationMs: Long, val target: String? = null) : AskResult
    data class Failed(val kind: FailureKind, val detail: String) : AskResult
}

enum class FailureKind { NOT_ALLOWED, TOKEN_REJECTED, UNREACHABLE, BUSY, TIMED_OUT, BRIDGE_ERROR }

/** Outcome of "Test connection". */
enum class ConnectionCheck { OK, NOT_ALLOWED, TOKEN_REJECTED, UNREACHABLE }

/**
 * Talks to the bridge. One WebSocket per question: it is simple and recovers
 * cleanly when the phone changes networks (Tailscale makes the handshake cheap).
 * No Android APIs here, so it runs in JVM unit tests.
 */
class BridgeClient(
    private val http: OkHttpClient = defaultHttpClient(),
    // Long: with spoken approvals (M4) Claude can work for a while. The bridge
    // has its own timeout and always answers; this is only a safety net.
    private val answerTimeoutMs: Long = 30 * 60_000L,
    private val checkTimeoutMs: Long = 10_000L,
    private val allowHost: (String) -> Boolean = TailscaleHost::isAllowed,
) {
    suspend fun ask(
        host: String,
        port: Int,
        token: String,
        text: String,
        id: String = UUID.randomUUID().toString(),
        onApproval: (ServerMessage.Approval) -> Unit = {},
    ): AskResult {
        if (!allowHost(host)) return AskResult.Failed(FailureKind.NOT_ALLOWED, "Not a Tailscale address: $host")

        val result = withTimeoutOrNull(answerTimeoutMs) {
            suspendCancellableCoroutine { cont ->
                val done = AtomicBoolean(false)
                fun finish(r: AskResult, ws: WebSocket) {
                    if (done.compareAndSet(false, true)) {
                        ws.close(1000, null)
                        if (cont.isActive) cont.resume(r)
                    }
                }

                val socket = http.newWebSocket(request(host, port, token), object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        webSocket.send(Protocol.ask(id, text))
                    }

                    override fun onMessage(webSocket: WebSocket, text: String) {
                        when (val msg = Protocol.parse(text)) {
                            is ServerMessage.Reply -> if (msg.id == id) {
                                finish(AskResult.Answer(msg.text, msg.sessionId, msg.durationMs, msg.target), webSocket)
                            }
                            is ServerMessage.Error -> if (msg.id == id || msg.id == null) {
                                val kind = if (msg.message.startsWith("Busy")) FailureKind.BUSY else FailureKind.BRIDGE_ERROR
                                finish(AskResult.Failed(kind, msg.message), webSocket)
                            }
                            is ServerMessage.Approval -> if (!done.get()) onApproval(msg)
                            is ServerMessage.Unknown -> Unit
                        }
                    }

                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                        val r = if (response?.code == 401) {
                            AskResult.Failed(FailureKind.TOKEN_REJECTED, "HTTP 401")
                        } else {
                            AskResult.Failed(FailureKind.UNREACHABLE, t.message ?: t.javaClass.simpleName)
                        }
                        finish(r, webSocket)
                    }

                    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                        finish(AskResult.Failed(FailureKind.BRIDGE_ERROR, "The bridge closed the connection ($code)."), webSocket)
                    }
                })
                cont.invokeOnCancellation { socket.cancel() }
            }
        }
        return result ?: AskResult.Failed(FailureKind.TIMED_OUT, "No answer after ${answerTimeoutMs / 1000}s")
    }

    /** Opens a connection and closes it again: checks the address, network and token. */
    suspend fun check(host: String, port: Int, token: String): ConnectionCheck {
        if (!allowHost(host)) return ConnectionCheck.NOT_ALLOWED
        val result = withTimeoutOrNull(checkTimeoutMs) {
            suspendCancellableCoroutine { cont ->
                val done = AtomicBoolean(false)
                fun finish(r: ConnectionCheck, ws: WebSocket) {
                    if (done.compareAndSet(false, true)) {
                        ws.close(1000, null)
                        if (cont.isActive) cont.resume(r)
                    }
                }
                val socket = http.newWebSocket(request(host, port, token), object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) = finish(ConnectionCheck.OK, webSocket)
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = finish(
                        if (response?.code == 401) ConnectionCheck.TOKEN_REJECTED else ConnectionCheck.UNREACHABLE,
                        webSocket,
                    )
                })
                cont.invokeOnCancellation { socket.cancel() }
            }
        }
        return result ?: ConnectionCheck.UNREACHABLE
    }

    private fun request(host: String, port: Int, token: String): Request =
        Request.Builder()
            .url("ws://${host.trim()}:$port")
            .header("Authorization", "Bearer $token")
            .build()

    companion object {
        fun defaultHttpClient(): OkHttpClient =
            OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS) // replies can take minutes; the bridge pings
                .pingInterval(20, TimeUnit.SECONDS)
                .build()
    }
}

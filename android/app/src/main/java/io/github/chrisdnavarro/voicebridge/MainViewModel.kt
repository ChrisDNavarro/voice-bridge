package io.github.chrisdnavarro.voicebridge

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.launch
import java.util.UUID

enum class Phase { IDLE, LISTENING, THINKING, SPEAKING }

data class Turn(
    val id: String,
    val question: String,
    val answer: String? = null,
    val error: String? = null,
)

data class UiState(
    val phase: Phase = Phase.IDLE,
    val partial: String = "",
    val turns: List<Turn> = emptyList(),
    val notice: String? = null,
    /** Where the next question goes ("byte battle · physics" or "Chat"); null until the bridge says. */
    val target: String? = null,
)

/** What the user hears for each failure; the detail is shown on screen. */
fun spokenFailure(kind: FailureKind): String = when (kind) {
    FailureKind.NOT_ALLOWED -> "The bridge address isn't a Tailscale address. Check settings."
    FailureKind.TOKEN_REJECTED -> "The bridge rejected the token. Check it in settings."
    FailureKind.UNREACHABLE -> "I can't reach the bridge. Check that Tailscale is on, on both devices."
    FailureKind.BUSY -> "Claude is still answering your last question. Try again in a moment."
    FailureKind.TIMED_OUT -> "Claude didn't answer in time."
    FailureKind.BRIDGE_ERROR -> "Something went wrong on the bridge."
}

fun spokenCheck(result: ConnectionCheck): String = when (result) {
    ConnectionCheck.OK -> "Connected to the bridge."
    ConnectionCheck.NOT_ALLOWED -> spokenFailure(FailureKind.NOT_ALLOWED)
    ConnectionCheck.TOKEN_REJECTED -> spokenFailure(FailureKind.TOKEN_REJECTED)
    ConnectionCheck.UNREACHABLE -> spokenFailure(FailureKind.UNREACHABLE)
}

class MainViewModel(app: Application) : AndroidViewModel(app) {
    val settings = SettingsStore(app)
    private val client = BridgeClient()

    var state by mutableStateOf(UiState(target = settings.lastTarget))
        private set
    var voices by mutableStateOf<List<VoiceOption>>(emptyList())
        private set
    var checking by mutableStateOf(false)
        private set

    // The callbacks run later on the main thread, after construction, so they
    // go through member functions (a property can't reference itself here).
    private val speaker = Speaker(
        app,
        onReady = ::onSpeakerReady,
        onFinished = { if (state.phase == Phase.SPEAKING) state = state.copy(phase = Phase.IDLE) },
    )

    private val listener = Listener(
        app,
        onPartial = { text -> if (state.phase == Phase.LISTENING) state = state.copy(partial = text) },
        onFinal = ::onHeard,
        onError = { message ->
            if (state.phase == Phase.LISTENING) {
                state = state.copy(partial = "", notice = message)
                say(message)
            }
        },
    )

    private fun onSpeakerReady() {
        speaker.setVoice(settings.voiceName)
        speaker.setRate(settings.speechRate)
        voices = speaker.voices()
    }

    val isConfigured: Boolean get() = settings.isConfigured

    /** The one big button. Its meaning depends on the phase. */
    fun onTalkTapped() {
        when (state.phase) {
            Phase.IDLE -> startListening()
            Phase.LISTENING -> listener.stop()
            Phase.THINKING -> state = state.copy(notice = "Still waiting for Claude…")
            Phase.SPEAKING -> {
                speaker.stop()
                state = state.copy(phase = Phase.IDLE, notice = null)
            }
        }
    }

    private fun startListening() {
        if (!settings.isConfigured) {
            state = state.copy(notice = "Set up the bridge in Settings first.")
            return
        }
        if (!listener.isAvailable) {
            state = state.copy(notice = "Speech recognition isn't available on this phone.")
            return
        }
        speaker.stop()
        state = state.copy(phase = Phase.LISTENING, partial = "", notice = null)
        listener.start()
    }

    private fun onHeard(text: String) {
        if (state.phase != Phase.LISTENING) return
        val question = text.trim()
        if (question.isEmpty()) {
            state = state.copy(partial = "")
            say("I didn't catch that.")
            return
        }
        val token = settings.token()
        if (token == null) {
            state = state.copy(partial = "", notice = "The saved token couldn't be read. Enter it again in Settings.")
            say("I couldn't read the saved token. Enter it again in settings.")
            return
        }

        val turn = Turn(id = UUID.randomUUID().toString(), question = question)
        state = state.copy(phase = Phase.THINKING, partial = "", turns = state.turns + turn)

        viewModelScope.launch {
            val result = client.ask(settings.host, settings.port, token, question, id = turn.id)
            when (result) {
                is AskResult.Answer -> {
                    update(turn.id) { it.copy(answer = result.text) }
                    result.target?.let { settings.lastTarget = it }
                    state = state.copy(phase = Phase.SPEAKING, target = result.target ?: state.target)
                    speaker.speak(result.text)
                }
                is AskResult.Failed -> {
                    val spoken = spokenFailure(result.kind)
                    update(turn.id) { it.copy(error = "$spoken (${result.detail})") }
                    say(spoken)
                }
            }
        }
    }

    private fun update(id: String, f: (Turn) -> Turn) {
        state = state.copy(turns = state.turns.map { if (it.id == id) f(it) else it })
    }

    /** Speak a short status message (errors, test results). */
    private fun say(text: String) {
        state = state.copy(phase = Phase.SPEAKING)
        speaker.speak(text)
    }

    // --- Settings -----------------------------------------------------------

    /** Saves settings. Returns an error message, or null when saved. Blank token keeps the old one. */
    fun saveSettings(host: String, port: String, token: String): String? {
        TailscaleHost.problem(host)?.let { return it }
        TailscaleHost.portProblem(port)?.let { return it }
        if (token.isBlank() && !settings.hasToken()) return "Enter the bridge token."
        if (token.isNotBlank() && token.trim().length < 32) return "That token looks too short (the bridge's is 43 characters)."
        settings.host = host
        settings.port = port.trim().toInt()
        if (token.isNotBlank()) settings.saveToken(token)
        return null
    }

    fun testConnection(onResult: (String) -> Unit) {
        val token = settings.token()
        if (!settings.isConfigured || token == null) {
            onResult("Save the address and token first.")
            return
        }
        checking = true
        viewModelScope.launch {
            val result = client.check(settings.host, settings.port, token)
            checking = false
            val message = spokenCheck(result)
            onResult(message)
            say(message)
        }
    }

    fun chooseVoice(name: String?) {
        settings.voiceName = name
        speaker.setVoice(name)
    }

    fun chooseRate(rate: Float) {
        settings.speechRate = rate
        speaker.setRate(rate)
    }

    fun previewVoice() = say("This is how Claude's replies will sound.")

    fun stopSpeaking() {
        speaker.stop()
        if (state.phase == Phase.SPEAKING) state = state.copy(phase = Phase.IDLE)
    }

    fun clearNotice() {
        state = state.copy(notice = null)
    }

    fun permissionDenied() {
        state = state.copy(notice = "Voice Bridge needs the microphone to hear you.")
    }

    override fun onCleared() {
        listener.destroy()
        speaker.shutdown()
    }
}

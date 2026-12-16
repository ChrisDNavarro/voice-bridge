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
    /** What Chris said; null for a turn that only shows the bridge (an approval request). */
    val question: String?,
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
    FailureKind.BUSY -> "Claude is still working on your last question. Say Bridge, stop to cancel it."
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
    /** What the next recognized speech is for. */
    private enum class Heard { QUESTION, APPROVAL_ANSWER, WHILE_WAITING }

    private var heardFor = Heard.QUESTION
    /** The main question is still waiting for Claude's reply. */
    private var waiting = false
    /** Listen for the approval answer once the request has been read aloud. */
    private var listenAfterSpeech = false
    private var answerRetries = 0

    private val speaker = Speaker(
        app,
        onReady = ::onSpeakerReady,
        onFinished = ::onSpeechFinished,
    )

    private val listener = Listener(
        app,
        onPartial = { text -> if (state.phase == Phase.LISTENING) state = state.copy(partial = text) },
        onFinal = ::onHeard,
        onError = ::onListenError,
    )

    private fun onSpeechFinished() {
        if (state.phase != Phase.SPEAKING) return
        if (listenAfterSpeech) {
            listenAfterSpeech = false
            listen(Heard.APPROVAL_ANSWER)
            return
        }
        state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE)
    }

    private fun onListenError(message: String) {
        if (state.phase != Phase.LISTENING) return
        if (heardFor == Heard.APPROVAL_ANSWER && answerRetries < 1) {
            answerRetries++
            listenAfterSpeech = true
            say("Say approve or deny.")
            return
        }
        state = state.copy(partial = "", notice = message)
        say(message)
    }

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
            // While Claude works: listen anyway, for "Bridge, stop" or an approval answer.
            Phase.THINKING -> listen(Heard.WHILE_WAITING)
            Phase.SPEAKING -> {
                speaker.stop()
                if (listenAfterSpeech) {
                    // Tapped while an approval request was being read: answer right away.
                    listenAfterSpeech = false
                    listen(Heard.APPROVAL_ANSWER)
                } else {
                    state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, notice = null)
                }
            }
        }
    }

    private fun listen(purpose: Heard) {
        if (!listener.isAvailable) return
        heardFor = purpose
        speaker.stop()
        state = state.copy(phase = Phase.LISTENING, partial = "", notice = null)
        listener.start()
    }

    private fun startListening() {
        heardFor = Heard.QUESTION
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
        if (heardFor != Heard.QUESTION) {
            onHeardWhileWaiting(text.trim())
            return
        }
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
        waiting = true

        viewModelScope.launch {
            val result = client.ask(settings.host, settings.port, token, question, id = turn.id) { approval ->
                viewModelScope.launch { onApproval(approval) }
            }
            waiting = false
            listenAfterSpeech = false
            if (state.phase == Phase.LISTENING) listener.cancel()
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

    /** Claude wants to act: show and read the request, then listen for the answer. */
    private fun onApproval(approval: ServerMessage.Approval) {
        if (!waiting) return
        state = state.copy(turns = state.turns + Turn(id = approval.approvalId, question = null, answer = approval.text))
        answerRetries = 0
        if (state.phase == Phase.LISTENING) listener.cancel()
        listenAfterSpeech = true
        say(approval.text)
    }

    /** Speech heard while Claude works: an approval answer, or "Bridge, stop". Sent as its own ask. */
    private fun onHeardWhileWaiting(said: String) {
        if (said.isEmpty()) {
            state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "")
            return
        }
        val token = settings.token() ?: return
        val turn = Turn(id = UUID.randomUUID().toString(), question = said)
        state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "", turns = state.turns + turn)
        viewModelScope.launch {
            when (val r = client.ask(settings.host, settings.port, token, said, id = turn.id)) {
                is AskResult.Answer -> {
                    update(turn.id) { it.copy(answer = r.text) }
                    if (waiting) say(r.text)
                }
                is AskResult.Failed -> {
                    val spoken = if (r.kind == FailureKind.BUSY) "Claude is still working. Say Bridge, stop to cancel." else spokenFailure(r.kind)
                    update(turn.id) { it.copy(error = spoken) }
                    if (waiting) say(spoken)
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

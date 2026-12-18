package io.github.chrisdnavarro.voicebridge

import android.Manifest
import android.app.Application
import android.content.pm.PackageManager
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import kotlinx.coroutines.MainScope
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
    FailureKind.BUSY -> "Claude is still working on your last question. Say Waldo, stop to cancel it."
    FailureKind.TIMED_OUT -> "Claude didn't answer in time."
    FailureKind.BRIDGE_ERROR -> "Something went wrong on the bridge."
}

fun spokenCheck(result: ConnectionCheck): String = when (result) {
    ConnectionCheck.OK -> "Connected to the bridge."
    ConnectionCheck.NOT_ALLOWED -> spokenFailure(FailureKind.NOT_ALLOWED)
    ConnectionCheck.TOKEN_REJECTED -> spokenFailure(FailureKind.TOKEN_REJECTED)
    ConnectionCheck.UNREACHABLE -> spokenFailure(FailureKind.UNREACHABLE)
}

/**
 * The conversation: listening, the bridge, and speech. There is one per
 * process, not per screen, so a turn carries on when the screen locks or the
 * activity goes away. While a turn is in progress, [VoiceService] keeps the
 * app in the foreground so it can still hear and speak. Main thread only.
 */
class Conversation private constructor(private val app: Application) {
    val settings = SettingsStore(app)
    private val client = BridgeClient()
    private val scope = MainScope()
    private val mic = EarbudMic(app) { settings.earbudMic }
    private val main = android.os.Handler(android.os.Looper.getMainLooper())

    private val history = TurnStore(java.io.File(app.filesDir, "turns.json"))
    private var current by mutableStateOf(UiState(target = settings.lastTarget, turns = history.load()))

    var state: UiState
        get() = current
        private set(value) {
            val before = current
            current = value
            if (before.turns !== value.turns) history.save(value.turns)
            if (before.phase != value.phase) phaseChanged(value.phase)
        }
    var voices by mutableStateOf<List<VoiceOption>>(emptyList())
        private set
    var checking by mutableStateOf(false)
        private set

    /** The talk screen is showing. Replies that arrive while it isn't also go to a notification. */
    var visible = false

    private var heardFor = Listen.QUESTION
    /** The main question is still waiting for Claude's reply. */
    private var waiting = false
    /** Listen for the approval answer once the request has been read aloud. */
    private var listenAfterSpeech = false
    private var answerRetries = 0
    /** Bumped whenever listening starts or stops, so a late "mic ready" is ignored. */
    private var listenGeneration = 0
    /**
     * Hands-free session: once called, keep listening for the next question
     * after each reply, until Chris says goodbye or stays quiet for a while.
     */
    private var session = false
    private var lastHeardAt = 0L

    // The callbacks run later on the main thread, after construction, so they
    // go through member functions (a property can't reference itself here).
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

    /** Keep the app alive and audible while a turn is in progress; route the mic only while listening. */
    private fun phaseChanged(phase: Phase) {
        if (phase == Phase.THINKING || phase == Phase.IDLE) mic.release()
        if (phase == Phase.IDLE && !waiting) {
            VoiceService.stop(app)
        } else if (hasMic()) {
            VoiceService.show(app, statusText(phase))
        }
    }

    private fun statusText(phase: Phase): String = when (phase) {
        Phase.LISTENING -> "Listening"
        Phase.SPEAKING -> "Speaking"
        else -> "Claude is working"
    }

    private fun hasMic(): Boolean =
        ContextCompat.checkSelfPermission(app, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    private fun onSpeechFinished() {
        if (state.phase != Phase.SPEAKING) return
        if (listenAfterSpeech) {
            listenAfterSpeech = false
            listen(Listen.APPROVAL_ANSWER)
            return
        }
        if (!waiting && session) {
            // Ready for the next question, no tap needed.
            listen(Listen.QUESTION)
            return
        }
        state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE)
    }

    private fun onListenError(message: String, silence: Boolean) {
        if (state.phase != Phase.LISTENING) return
        if (heardFor == Listen.APPROVAL_ANSWER && answerRetries < 1) {
            answerRetries++
            listenAfterSpeech = true
            say("Say approve or deny.")
            return
        }
        if (heardFor == Listen.QUESTION && session && silence) {
            keepListeningOrRest()
            return
        }
        session = false
        state = state.copy(partial = "", notice = message)
        say(message)
    }

    /** Nothing was said: listen again, unless it has been quiet long enough to stop. */
    private fun keepListeningOrRest() {
        if (Session.quietTooLong(lastHeardAt, System.currentTimeMillis())) {
            endSession("Going quiet.")
            return
        }
        // The recognizer needs a moment before it can start again.
        val generation = ++listenGeneration
        state = state.copy(partial = "")
        main.postDelayed({
            if (generation == listenGeneration && state.phase == Phase.LISTENING) beginListening()
        }, RESTART_DELAY_MS)
    }

    /** End the hands-free session; [goodbye] is spoken, then the app rests. */
    private fun endSession(goodbye: String?) {
        session = false
        if (state.phase == Phase.LISTENING) cancelListening()
        if (goodbye != null) say(goodbye) else state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "")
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
            // A tap before anything is heard ends the hands-free session; otherwise it means "done talking".
            Phase.LISTENING -> if (session && state.partial.isEmpty()) endSession(null) else listener.stop()
            // While Claude works: listen anyway, for "Waldo, stop" or an approval answer.
            Phase.THINKING -> listen(Listen.WHILE_WAITING)
            Phase.SPEAKING -> {
                speaker.stop()
                if (listenAfterSpeech) {
                    // Tapped while an approval request was being read: answer right away.
                    listenAfterSpeech = false
                    listen(Listen.APPROVAL_ANSWER)
                } else if (!waiting && session) {
                    listen(Listen.QUESTION)
                } else {
                    state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, notice = null)
                }
            }
        }
    }

    /** The assistant gesture or the earbud button: start listening, whatever is going on. */
    fun onTrigger() {
        val purpose = Trigger.respond(state.phase, waiting, listenAfterSpeech) ?: return
        listenAfterSpeech = false
        if (purpose == Listen.QUESTION) startListening() else listen(purpose)
    }

    private fun listen(purpose: Listen) {
        if (!listener.isAvailable) return
        heardFor = purpose
        beginListening()
    }

    private fun startListening() {
        heardFor = Listen.QUESTION
        session = settings.keepListening
        lastHeardAt = System.currentTimeMillis()
        if (!settings.isConfigured) {
            state = state.copy(notice = "Set up the bridge in Settings first.")
            say("Set up the bridge in Voice Bridge settings first.")
            return
        }
        if (!listener.isAvailable) {
            state = state.copy(notice = "Speech recognition isn't available on this phone.")
            return
        }
        beginListening()
    }

    /** Route the mic to the earbuds if they're connected, then start the recognizer. */
    private fun beginListening() {
        speaker.stop()
        val generation = ++listenGeneration
        state = state.copy(phase = Phase.LISTENING, partial = "", notice = null)
        mic.acquire {
            if (generation == listenGeneration && state.phase == Phase.LISTENING) listener.start()
        }
    }

    private fun cancelListening() {
        listenGeneration++
        listener.cancel()
    }

    private fun onHeard(text: String) {
        if (state.phase != Phase.LISTENING) return
        if (heardFor != Listen.QUESTION) {
            onHeardWhileWaiting(text.trim())
            return
        }
        val question = text.trim()
        if (question.isEmpty()) {
            if (session) {
                keepListeningOrRest()
                return
            }
            state = state.copy(partial = "")
            say("I didn't catch that.")
            return
        }
        lastHeardAt = System.currentTimeMillis()
        PhoneCommands.parse(question)?.let {
            runPhoneCommand(it, question)
            return
        }
        val token = settings.token()
        if (token == null) {
            state = state.copy(partial = "", notice = "The saved token couldn't be read. Enter it again in Settings.")
            say("I couldn't read the saved token. Enter it again in settings.")
            return
        }

        val turn = Turn(id = UUID.randomUUID().toString(), question = question)
        waiting = true
        state = state.copy(phase = Phase.THINKING, partial = "", turns = state.turns + turn)

        scope.launch {
            val result = client.ask(settings.host, settings.port, token, question, id = turn.id) { approval ->
                scope.launch { onApproval(approval) }
            }
            waiting = false
            listenAfterSpeech = false
            if (state.phase == Phase.LISTENING) cancelListening()
            when (result) {
                is AskResult.Answer -> {
                    update(turn.id) { it.copy(answer = result.text) }
                    result.target?.let { settings.lastTarget = it }
                    state = state.copy(phase = Phase.SPEAKING, target = result.target ?: state.target)
                    speaker.speak(result.text)
                    if (!visible) Notices.reply(app, result.target ?: "Claude", result.text)
                }
                is AskResult.Failed -> {
                    session = false
                    val spoken = spokenFailure(result.kind)
                    update(turn.id) { it.copy(error = "$spoken (${result.detail})") }
                    say(spoken)
                    if (!visible) Notices.reply(app, "Voice Bridge", spoken)
                }
            }
        }
    }

    /**
     * Opens the Claude app (set by the activity while it is on screen). Returns
     * something to say, such as "unlock first" or "not installed", or null.
     */
    var openClaudeApp: (() -> String?)? = null

    /** A command the phone handles itself; nothing goes to the bridge. */
    private fun runPhoneCommand(command: PhoneCommand, said: String) {
        when (command) {
            PhoneCommand.END_SESSION -> {
                state = state.copy(partial = "", turns = state.turns + Turn(UUID.randomUUID().toString(), said, answer = "Okay."))
                endSession("Okay.")
            }
            PhoneCommand.OPEN_CLAUDE_APP -> {
                session = false
                val turn = Turn(id = UUID.randomUUID().toString(), question = said, answer = "Opening the Claude app.")
                state = state.copy(phase = Phase.IDLE, partial = "", turns = state.turns + turn)
                val open = openClaudeApp
                val problem = if (open == null) "Open Voice Bridge first, then say it again." else open()
                if (problem != null) {
                    update(turn.id) { it.copy(answer = null, error = problem) }
                    say(problem)
                }
            }
        }
    }

    /** Speak a message from the screen (the activity), e.g. after the phone was unlocked. */
    fun announce(text: String) = say(text)

    /** Claude wants to act: show and read the request, then listen for the answer. */
    private fun onApproval(approval: ServerMessage.Approval) {
        if (!waiting) return
        state = state.copy(turns = state.turns + Turn(id = approval.approvalId, question = null, answer = approval.text))
        answerRetries = 0
        if (state.phase == Phase.LISTENING) cancelListening()
        listenAfterSpeech = true
        say(approval.text)
    }

    /** Speech heard while Claude works: an approval answer, or "Waldo, stop". Sent as its own ask. */
    private fun onHeardWhileWaiting(said: String) {
        if (said.isEmpty()) {
            state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "")
            return
        }
        if (PhoneCommands.parse(said) == PhoneCommand.END_SESSION && heardFor == Listen.WHILE_WAITING) {
            // Claude keeps working; its reply is still spoken, but no listening afterwards.
            session = false
            state = state.copy(phase = Phase.THINKING, partial = "", turns = state.turns + Turn(UUID.randomUUID().toString(), said, answer = "Okay. I'll still read Claude's reply."))
            return
        }
        if (PhoneCommands.parse(said) == PhoneCommand.OPEN_CLAUDE_APP && !listenAfterSpeech && heardFor == Listen.WHILE_WAITING) {
            session = false
            // Claude keeps working; its reply and any approval are still spoken.
            val turn = Turn(id = UUID.randomUUID().toString(), question = said, answer = "Opening the Claude app. Claude keeps working here.")
            state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "", turns = state.turns + turn)
            openClaudeApp?.invoke()?.let { problem ->
                update(turn.id) { it.copy(answer = null, error = problem) }
                say(problem)
            }
            return
        }
        val token = settings.token() ?: return
        val turn = Turn(id = UUID.randomUUID().toString(), question = said)
        state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE, partial = "", turns = state.turns + turn)
        scope.launch {
            when (val r = client.ask(settings.host, settings.port, token, said, id = turn.id)) {
                is AskResult.Answer -> {
                    update(turn.id) { it.copy(answer = r.text) }
                    if (waiting) say(r.text)
                }
                is AskResult.Failed -> {
                    val spoken = if (r.kind == FailureKind.BUSY) "Claude is still working. Say Waldo, stop to cancel." else spokenFailure(r.kind)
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
        scope.launch {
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

    fun chooseKeepListening(on: Boolean) {
        settings.keepListening = on
        if (!on) session = false
    }

    fun chooseEarbudMic(on: Boolean) {
        settings.earbudMic = on
    }

    fun previewVoice() = say("This is how Claude's replies will sound.")

    fun stopSpeaking() {
        speaker.stop()
        if (state.phase == Phase.SPEAKING) state = state.copy(phase = if (waiting) Phase.THINKING else Phase.IDLE)
    }

    fun clearNotice() {
        state = state.copy(notice = null)
    }

    fun permissionDenied() {
        state = state.copy(notice = "Voice Bridge needs the microphone to hear you.")
    }

    companion object {
        private const val RESTART_DELAY_MS = 250L

        @Volatile private var instance: Conversation? = null

        fun get(app: Application): Conversation =
            instance ?: synchronized(this) { instance ?: Conversation(app).also { instance = it } }
    }
}

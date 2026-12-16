package io.github.chrisdnavarro.voicebridge

/** What the next recognized speech is for. */
enum class Listen { QUESTION, APPROVAL_ANSWER, WHILE_WAITING }

/**
 * Hands-free start (M5). The phone opens Voice Bridge with one of these
 * actions when it is the default assistant (assistant gesture, long-press
 * power) or the voice-command app (an earbud's voice-assistant gesture uses
 * Bluetooth voice recognition, which Android sends as VOICE_COMMAND).
 */
object Trigger {
    val ACTIONS = setOf(
        "android.intent.action.ASSIST",
        "android.intent.action.VOICE_COMMAND",
        "android.speech.action.VOICE_SEARCH_HANDS_FREE",
    )

    fun isTrigger(action: String?): Boolean = action in ACTIONS

    /**
     * What a trigger does in each phase: it always means "I want to talk".
     * Returns null when the phone is already listening.
     */
    fun respond(phase: Phase, waiting: Boolean, approvalBeingRead: Boolean): Listen? = when (phase) {
        Phase.IDLE -> Listen.QUESTION
        Phase.LISTENING -> null
        Phase.THINKING -> Listen.WHILE_WAITING
        Phase.SPEAKING -> when {
            approvalBeingRead -> Listen.APPROVAL_ANSWER
            waiting -> Listen.WHILE_WAITING
            else -> Listen.QUESTION
        }
    }
}

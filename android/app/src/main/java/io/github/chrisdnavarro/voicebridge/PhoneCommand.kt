package io.github.chrisdnavarro.voicebridge

/**
 * Commands the phone handles itself instead of sending to the bridge:
 * - hand off to the Claude app, whose chats the bridge can't reach (claude.ai has no API for them);
 * - end the hands-free session ("goodbye", "Waldo, stop listening").
 */
enum class PhoneCommand { OPEN_CLAUDE_APP, END_SESSION }

object PhoneCommands {
    /** The Claude Android app. */
    const val CLAUDE_PACKAGE = "com.anthropic.claude"

    // Speech recognition often hears "Claude" as "cloud" or "clawed".
    // "Switch to Claude" could be a project named claude, so it needs "app".
    /** The command word: "Waldo" (or a mishearing), or the original "Bridge". */
    private const val CALL = """(?:(?:hey|ok(?:ay)?)[\s,]+)?(?:waldo|wall\s?doe?|bridge)\b"""
    private const val NAME = """(?:the\s+)?(?:claude|cloud|clawed|clod|claud)"""
    private val openClaude = Regex(
        """^$CALL[\s,.!]*(?:please\s+)?""" +
            """(?:(?:open|launch|start)\s+$NAME(?:\s+app)?|(?:switch|go)\s+to\s+$NAME\s+app)""" +
            """(?:\s+please)?[\s.!?]*$""",
        RegexOption.IGNORE_CASE,
    )

    // The whole utterance must be the phrase, so "that's all the tests" still goes to Claude.
    private val endSession = Regex(
        """^(?:$CALL[\s,.!]*)?(?:ok(?:ay)?[\s,.!]+)?(?:thanks?(?:\s+you)?[\s,.!]+)?""" +
            """(?:stop\s+listening|that'?s\s+all|that\s+is\s+all|that'?ll\s+be\s+all|good\s*bye|bye(?:\s+bye)?|go\s+to\s+sleep|i'?m\s+done|i\s+am\s+done|we'?re\s+done)""" +
            """(?:[\s,.!]+(?:for\s+now|thanks?(?:\s+you)?))?[\s.!?]*$""",
        RegexOption.IGNORE_CASE,
    )

    fun parse(said: String): PhoneCommand? {
        val text = said.trim()
        return when {
            openClaude.matches(text) -> PhoneCommand.OPEN_CLAUDE_APP
            endSession.matches(text) -> PhoneCommand.END_SESSION
            else -> null
        }
    }
}

/** When a hands-free session stops listening on its own. */
object Session {
    /** Stop after this long without hearing anything. */
    const val QUIET_LIMIT_MS = 2 * 60_000L

    fun quietTooLong(lastHeardAt: Long, now: Long): Boolean = now - lastHeardAt >= QUIET_LIMIT_MS
}

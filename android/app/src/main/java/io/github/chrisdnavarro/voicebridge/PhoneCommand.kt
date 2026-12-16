package io.github.chrisdnavarro.voicebridge

/**
 * "Bridge, …" commands the phone handles itself instead of sending to the
 * bridge. Only one so far: hand off to the Claude app, whose chats the bridge
 * can't reach (claude.ai has no API for them).
 */
enum class PhoneCommand { OPEN_CLAUDE_APP }

object PhoneCommands {
    /** The Claude Android app. */
    const val CLAUDE_PACKAGE = "com.anthropic.claude"

    // Speech recognition often hears "Claude" as "cloud" or "clawed".
    // "Switch to Claude" could be a project named claude, so it needs "app".
    private const val NAME = """(?:the\s+)?(?:claude|cloud|clawed|clod|claud)"""
    private val openClaude = Regex(
        """^(?:hey\s+)?bridge\b[\s,.!]*(?:please\s+)?""" +
            """(?:(?:open|launch|start)\s+$NAME(?:\s+app)?|(?:switch|go)\s+to\s+$NAME\s+app)""" +
            """(?:\s+please)?[\s.!?]*$""",
        RegexOption.IGNORE_CASE,
    )

    fun parse(said: String): PhoneCommand? =
        if (openClaude.matches(said.trim())) PhoneCommand.OPEN_CLAUDE_APP else null
}

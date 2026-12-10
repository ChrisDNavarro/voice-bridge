package io.github.chrisdnavarro.voicebridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechTextTest {
    private fun clean(s: String) = SpeechText.clean(s)

    @Test
    fun plainTextUnchanged() {
        assertEquals("The tests pass. Nothing else changed.", clean("The tests pass. Nothing else changed."))
    }

    @Test
    fun codeBlocksBecomeANote() {
        val out = clean("Here's the fix:\n\n```kotlin\nval x = 1\nprintln(x)\n```\n\nThat should do it.")
        assertEquals("Here's the fix: ${SpeechText.CODE_NOTE} That should do it.", out)
        assertFalse(out.contains("val x"))
    }

    @Test
    fun unclosedCodeBlockIsStillRemoved() {
        assertEquals("Start. ${SpeechText.CODE_NOTE}", clean("Start.\n```\nhalf a block"))
    }

    @Test
    fun consecutiveCodeBlocksSayTheNoteOnce() {
        val out = clean("```\na\n```\n```\nb\n```")
        assertEquals(SpeechText.CODE_NOTE, out)
    }

    @Test
    fun stripsMarkdownMarkers() {
        assertEquals(
            "Summary. This is important and also this. Use npm test to run it.",
            clean("## Summary\n\nThis is **important** and *also* this.\n\nUse `npm test` to run it."),
        )
    }

    @Test
    fun listsBecomeSentences() {
        assertEquals("Three things: First item. Second item. Third item.", clean("Three things:\n- First item\n- Second item\n1. Third item"))
    }

    @Test
    fun linksKeepTheirText() {
        assertEquals("See the docs and a link.", clean("See [the docs](https://example.com/docs) and https://example.com/x."))
    }

    @Test
    fun longPathsBecomeFileNames() {
        assertEquals("I changed server.ts and config.ts.", clean("I changed `bridge/src/server.ts` and C:\\Users\\me\\repo\\src\\config.ts."))
    }

    @Test
    fun datesAndShortSlashesSurvive() {
        assertEquals("On 12/09/2026, and/or later.", clean("On 12/09/2026, and/or later."))
    }

    @Test
    fun tablesReadAsCommaLists() {
        val out = clean("| Check | Result |\n| --- | --- |\n| Tests | Pass |")
        assertEquals("Check, Result. Tests, Pass.", out)
    }

    @Test
    fun snakeCaseIsNotTreatedAsEmphasis() {
        assertEquals("Set max_retries to 3.", clean("Set max_retries to 3."))
    }

    @Test
    fun chunksShortTextAsOne() {
        assertEquals(listOf("Hello there."), SpeechText.chunks("Hello there."))
        assertEquals(emptyList<String>(), SpeechText.chunks("   "))
    }

    @Test
    fun chunksAtSentenceBoundaries() {
        val text = "One two three. Four five six. Seven eight nine."
        val parts = SpeechText.chunks(text, max = 30)
        assertEquals(listOf("One two three. Four five six.", "Seven eight nine."), parts)
    }

    @Test
    fun chunksNeverExceedMaxAndKeepAllWords() {
        val words = (1..400).joinToString(" ") { "word$it" }
        val text = "$words. Short end. " + "x".repeat(120)
        val parts = SpeechText.chunks(text, max = 50)
        assertTrue(parts.all { it.length <= 50 })
        assertEquals(text.replace(" ", ""), parts.joinToString("").replace(" ", ""))
    }
}

package io.github.chrisdnavarro.voicebridge

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HandsFreeTest {
    @Test
    fun recognizesTheTriggerActions() {
        assertTrue(Trigger.isTrigger("android.intent.action.ASSIST"))
        assertTrue(Trigger.isTrigger("android.intent.action.VOICE_COMMAND"))
        assertTrue(Trigger.isTrigger("android.speech.action.VOICE_SEARCH_HANDS_FREE"))
        assertFalse(Trigger.isTrigger("android.intent.action.MAIN"))
        assertFalse(Trigger.isTrigger(null))
    }

    @Test
    fun aTriggerAlwaysMeansListen() {
        assertEquals(Listen.QUESTION, Trigger.respond(Phase.IDLE, waiting = false, approvalBeingRead = false))
        assertNull(Trigger.respond(Phase.LISTENING, waiting = false, approvalBeingRead = false))
        assertEquals(Listen.WHILE_WAITING, Trigger.respond(Phase.THINKING, waiting = true, approvalBeingRead = false))
    }

    @Test
    fun aTriggerWhileSpeakingInterruptsForTheRightPurpose() {
        // Reading an approval request: the answer to it.
        assertEquals(Listen.APPROVAL_ANSWER, Trigger.respond(Phase.SPEAKING, waiting = true, approvalBeingRead = true))
        // Claude still working (e.g. "Claude is still working" being said): "Bridge, stop" and friends.
        assertEquals(Listen.WHILE_WAITING, Trigger.respond(Phase.SPEAKING, waiting = true, approvalBeingRead = false))
        // Reading a reply: a new question.
        assertEquals(Listen.QUESTION, Trigger.respond(Phase.SPEAKING, waiting = false, approvalBeingRead = false))
    }

    @Test
    fun picksTheEarbudMicrophone() {
        val speaker = 2 // TYPE_BUILTIN_SPEAKER
        val earpiece = 1 // TYPE_BUILTIN_EARPIECE
        val sco = 7 // TYPE_BLUETOOTH_SCO
        val leAudio = 26 // TYPE_BLE_HEADSET
        assertEquals(2, EarbudMic.pick(listOf(earpiece, speaker, sco)))
        assertEquals(1, EarbudMic.pick(listOf(earpiece, leAudio)))
        assertEquals(1, EarbudMic.pick(listOf(leAudio, sco))) // classic Bluetooth first
        assertNull(EarbudMic.pick(listOf(earpiece, speaker)))
        assertNull(EarbudMic.pick(emptyList()))
    }

    @Test
    fun notificationPreviewIsCleanAndShort() {
        assertEquals("Tests pass.", Notices.preview("**Tests pass.**"))
        val long = "word ".repeat(200)
        val cut = Notices.preview(long, max = 50)
        assertTrue(cut.length <= 50)
        assertTrue(cut.endsWith("…"))
    }
}

class PhoneCommandTest {
    @Test
    fun opensTheClaudeApp() {
        for (said in listOf(
            "Bridge, open Claude",
            "bridge open claude",
            "Bridge, open the Claude app.",
            "Bridge open cloud",
            "Hey bridge, launch Claude please",
            "Bridge, switch to the Claude app",
            "Waldo, open Claude",
            "Hey Waldo open the Claude app",
            "wall doe, open cloud",
        )) {
            assertEquals(said, PhoneCommand.OPEN_CLAUDE_APP, PhoneCommands.parse(said))
        }
    }

    @Test
    fun leavesEverythingElseToTheBridge() {
        for (said in listOf(
            "open Claude",
            "Bridge, switch to byte battle",
            "Bridge, open claude code in byte battle",
            "What does Claude think about clouds?",
            "Bridge, back to chat",
            "Bridge, switch to Claude",
        )) {
            assertNull(said, PhoneCommands.parse(said))
        }
    }
}

class TurnStoreTest {
    @Test
    fun roundTripsTheConversation() {
        val turns = listOf(
            Turn("1", "What's left?", answer = "Two tests."),
            Turn("2", null, answer = "Claude wants to edit a.ts. Approve or deny?"),
            Turn("3", "Bridge, switch to x", error = "Busy"),
        )
        assertEquals(turns, TurnStore.decode(TurnStore.encode(turns)))
    }

    @Test
    fun marksQuestionsThatNeverGotAReply() {
        val back = TurnStore.decode(TurnStore.encode(listOf(Turn("1", "Run the tests"))))
        assertEquals(TurnStore.INTERRUPTED, back.single().error)
    }

    @Test
    fun keepsOnlyTheLatestTurns() {
        val many = (1..150).map { Turn("$it", "q$it", answer = "a$it") }
        val back = TurnStore.decode(TurnStore.encode(many))
        assertEquals(TurnStore.MAX_TURNS, back.size)
        assertEquals("150", back.last().id)
    }
}

class SessionTest {
    @Test
    fun endPhrasesEndTheSession() {
        for (said in listOf(
            "goodbye", "Bye.", "bye bye", "Bridge, stop listening", "bridge stop listening",
            "That's all", "thanks, that's all", "OK I'm done", "we're done for now", "Bridge, go to sleep",
            "thank you, goodbye",
        )) {
            assertEquals(said, PhoneCommand.END_SESSION, PhoneCommands.parse(said))
        }
    }

    @Test
    fun sentencesThatMerelyContainThemGoToClaude() {
        for (said in listOf(
            "That's all the tests passing?",
            "Say goodbye to the old parser",
            "Bridge, stop",
            "Waldo, stop",
            "Where's Waldo, open Claude",
            "I'm done with the refactor, what's next",
        )) {
            assertNull(said, PhoneCommands.parse(said))
        }
    }

    @Test
    fun quietLimit() {
        assertFalse(Session.quietTooLong(lastHeardAt = 0, now = Session.QUIET_LIMIT_MS - 1))
        assertTrue(Session.quietTooLong(lastHeardAt = 0, now = Session.QUIET_LIMIT_MS))
    }
}

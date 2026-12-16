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

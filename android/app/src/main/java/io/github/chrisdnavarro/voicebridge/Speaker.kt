package io.github.chrisdnavarro.voicebridge

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import java.util.Locale

data class VoiceOption(val name: String, val label: String)

/**
 * Reads replies aloud with the phone's text-to-speech engine. Audio is tagged
 * as assistant speech, so it plays in connected Bluetooth earbuds, and other
 * audio (music) is ducked while it speaks.
 */
class Speaker(
    context: Context,
    private val onReady: () -> Unit,
    private val onFinished: () -> Unit,
) : TextToSpeech.OnInitListener {

    private val main = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANT)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(attributes)
        .build()

    private val tts = TextToSpeech(context.applicationContext, this)
    private var ready = false
    private var pending: String? = null
    private var generation = 0
    private var lastUtterance: String? = null

    override fun onInit(status: Int) {
        if (status != TextToSpeech.SUCCESS) return
        ready = true
        tts.setAudioAttributes(attributes)
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String) = Unit
            override fun onDone(utteranceId: String) = finishedIfLast(utteranceId)
            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String) = finishedIfLast(utteranceId)
            override fun onError(utteranceId: String, errorCode: Int) = finishedIfLast(utteranceId)
        })
        main.post {
            onReady()
            pending?.let { pending = null; speak(it) }
        }
    }

    private fun finishedIfLast(id: String) {
        main.post {
            if (id == lastUtterance) {
                lastUtterance = null
                audio.abandonAudioFocusRequest(focus)
                onFinished()
            }
        }
    }

    /** Voices for the phone's language that work offline, best first. */
    fun voices(): List<VoiceOption> {
        if (!ready) return emptyList()
        val lang = Locale.getDefault().language
        return (tts.voices ?: emptySet())
            .filter { it.locale.language == lang && !it.isNetworkConnectionRequired && !notInstalled(it) }
            .sortedWith(compareBy<Voice>({ it.locale.country != Locale.getDefault().country }, { -it.quality }, { it.name }))
            .map { VoiceOption(it.name, "${it.locale.displayCountry.ifEmpty { it.locale.displayLanguage }} · ${it.name}") }
    }

    private fun notInstalled(v: Voice) =
        v.features?.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED) == true

    fun setVoice(name: String?) {
        if (!ready) return
        val voice = name?.let { n -> tts.voices?.firstOrNull { it.name == n } } ?: tts.defaultVoice
        if (voice != null) tts.voice = voice
    }

    fun setRate(rate: Float) {
        tts.setSpeechRate(rate)
    }

    /** Speaks [text] (markdown is cleaned up first), replacing anything already speaking. */
    fun speak(text: String) {
        if (!ready) {
            pending = text
            return
        }
        val chunks = SpeechText.chunks(SpeechText.clean(text), maxOf(100, TextToSpeech.getMaxSpeechInputLength() - 100))
        if (chunks.isEmpty()) {
            onFinished(); return
        }
        generation++
        audio.requestAudioFocus(focus)
        chunks.forEachIndexed { i, chunk ->
            val id = "vb-$generation-$i"
            if (i == chunks.lastIndex) lastUtterance = id
            tts.speak(chunk, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, id)
        }
    }

    /** Stops speaking immediately. Does not call onFinished. */
    fun stop() {
        pending = null
        lastUtterance = null
        if (ready) tts.stop()
        audio.abandonAudioFocusRequest(focus)
    }

    fun shutdown() {
        stop()
        tts.shutdown()
    }
}

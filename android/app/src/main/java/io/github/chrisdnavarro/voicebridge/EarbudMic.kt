package io.github.chrisdnavarro.voicebridge

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.annotation.RequiresApi

/**
 * Hears through the earbuds' microphone instead of the phone's (M5). Android
 * only records from Bluetooth earbuds over the "call" link (SCO, or LE Audio),
 * so the earbuds are made the communication device while listening and
 * released afterwards, which lets replies play over the normal high-quality
 * link. Needs Android 12; on older phones, or with no earbuds connected, the
 * phone's microphone is used. Main thread only.
 */
class EarbudMic(context: Context, private val enabled: () -> Boolean) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private var held = false
    private var pending: Runnable? = null
    private var watcher: Any? = null

    /** Route the mic to the earbuds if possible, then call [ready]. Always calls [ready] once. */
    fun acquire(ready: () -> Unit) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !enabled()) {
            release()
            ready()
            return
        }
        acquireS(ready)
    }

    @RequiresApi(Build.VERSION_CODES.S)
    private fun acquireS(ready: () -> Unit) {
        stopWaiting()
        val devices = audio.availableCommunicationDevices
        val device = pick(devices.map { it.type })?.let { devices[it] }
        if (device == null) {
            release()
            ready()
            return
        }
        if (held && audio.communicationDevice?.id == device.id) {
            ready()
            return
        }

        var done = false
        val finish = {
            if (!done) {
                done = true
                stopWaiting()
                ready()
            }
        }
        val listener = AudioManager.OnCommunicationDeviceChangedListener { now ->
            // Give the link a moment to carry audio before the recognizer starts.
            if (now?.id == device.id) main.postDelayed({ finish() }, SETTLE_MS)
        }
        audio.addOnCommunicationDeviceChangedListener({ main.post(it) }, listener)
        watcher = listener
        held = audio.setCommunicationDevice(device)
        if (!held) {
            finish()
            return
        }
        // If the switch is never reported, listen anyway rather than hang.
        val timeout = Runnable { finish() }
        pending = timeout
        main.postDelayed(timeout, CONNECT_TIMEOUT_MS)
    }

    /** Give the microphone (and the earbuds' audio link) back. */
    fun release() {
        stopWaiting()
        if (held && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audio.clearCommunicationDevice()
        held = false
    }

    private fun stopWaiting() {
        pending?.let(main::removeCallbacks)
        pending = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            (watcher as? AudioManager.OnCommunicationDeviceChangedListener)?.let(audio::removeOnCommunicationDeviceChangedListener)
        }
        watcher = null
    }

    companion object {
        const val CONNECT_TIMEOUT_MS = 3000L
        const val SETTLE_MS = 300L

        /** Earbud microphones: Bluetooth classic (SCO) first, then LE Audio. */
        private val EARBUD_TYPES = listOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)

        /** Index of the earbud microphone among the communication device types, or null. */
        fun pick(types: List<Int>): Int? =
            EARBUD_TYPES.firstNotNullOfOrNull { wanted -> types.indexOf(wanted).takeIf { it >= 0 } }
    }
}

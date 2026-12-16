package io.github.chrisdnavarro.voicebridge

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log

/**
 * Keeps Voice Bridge in the foreground while a turn is in progress (M5), so
 * it can hear, wait for Claude, and speak with the screen locked. It holds no
 * logic: [Conversation] starts it when a turn begins and stops it when the
 * conversation goes idle. Microphone type, so it must start while the app is
 * on screen (a tap or a trigger), which is always when a turn begins.
 */
class VoiceService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        Notices.createChannels(this)
        val notification = Notices.working(this, intent?.getStringExtra(EXTRA_STATUS) ?: "Claude is working")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(Notices.WORKING_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
        } else {
            startForeground(Notices.WORKING_ID, notification)
        }
        if (wakeLock == null) {
            // The CPU must stay up to hear the bridge's reply with the screen off.
            // Bounded by the client's own 30-minute answer timeout.
            wakeLock = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "VoiceBridge:turn")
                .apply { acquire(WAKE_LOCK_MS) }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
    }

    companion object {
        private const val TAG = "VoiceService"
        private const val EXTRA_STATUS = "status"
        private const val WAKE_LOCK_MS = 35 * 60_000L

        /** Main thread only. True from the start request until stop. */
        private var running = false

        /** Start the service, or update its notification if it is already running. */
        fun show(context: Context, status: String) {
            if (running) {
                context.getSystemService(NotificationManager::class.java)
                    .notify(Notices.WORKING_ID, Notices.working(context, status))
                return
            }
            try {
                val intent = Intent(context, VoiceService::class.java).putExtra(EXTRA_STATUS, status)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent) else context.startService(intent)
                running = true
            } catch (e: Exception) {
                // Not allowed from the background: the turn still runs while the screen is on.
                Log.w(TAG, "Couldn't start the foreground service", e)
            }
        }

        fun stop(context: Context) {
            if (!running) return
            running = false
            context.stopService(Intent(context, VoiceService::class.java))
        }
    }
}

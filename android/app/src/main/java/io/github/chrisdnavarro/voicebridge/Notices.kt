package io.github.chrisdnavarro.voicebridge

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Notifications (M5): a quiet one while a turn is in progress (the
 * foreground service needs it), and one for a reply that arrives while the
 * app isn't on screen, so long work that finishes mid-walk can be read later.
 */
object Notices {
    const val WORKING_CHANNEL = "working"
    const val REPLY_CHANNEL = "replies"
    const val WORKING_ID = 1
    const val REPLY_ID = 2

    fun createChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(WORKING_CHANNEL, "While Claude works", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while Voice Bridge listens, waits for Claude, or speaks."
            },
        )
        manager.createNotificationChannel(
            NotificationChannel(REPLY_CHANNEL, "Replies", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Claude's reply, when it arrives while Voice Bridge isn't on screen."
            },
        )
    }

    fun working(context: Context, status: String) =
        NotificationCompat.Builder(context, WORKING_CHANNEL)
            .setSmallIcon(R.drawable.ic_waldo)
            .setContentTitle("Voice Bridge")
            .setContentText(status)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openApp(context))
            .build()

    /** Post Claude's reply (or a failure). Skipped without notification permission. */
    fun reply(context: Context, title: String, text: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) return
        createChannels(context)
        val body = preview(text)
        val notification = NotificationCompat.Builder(context, REPLY_CHANNEL)
            .setSmallIcon(R.drawable.ic_waldo)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setContentIntent(openApp(context))
            .build()
        context.getSystemService(NotificationManager::class.java).notify(REPLY_ID, notification)
    }

    fun clearReply(context: Context) {
        context.getSystemService(NotificationManager::class.java).cancel(REPLY_ID)
    }

    private fun openApp(context: Context): PendingIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** Reply text for a notification: markdown cleaned up, cut at [max] characters. */
    fun preview(text: String, max: Int = 600): String {
        val clean = SpeechText.clean(text).trim()
        return if (clean.length <= max) clean else clean.take(max - 1).trimEnd() + "…"
    }
}

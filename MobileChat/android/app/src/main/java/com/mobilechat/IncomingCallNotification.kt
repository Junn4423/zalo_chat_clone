package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import org.json.JSONObject

object IncomingCallNotification {
  const val CHANNEL_ID = "incoming-calls-background-v1"
  const val NOTIFICATION_ID = 9060

  fun show(context: Context, payload: JSONObject) {
    val preferences = context.getSharedPreferences("mobilechat_call_session", Context.MODE_PRIVATE)
    val incomingCallId = payload.optJSONObject("signal")?.optString("callId").orEmpty()
    if (preferences.getString("dismissed_call", "") == incomingCallId) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
      val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      manager.createNotificationChannel(NotificationChannel(
        CHANNEL_ID,
        "Cuộc gọi đến",
        NotificationManager.IMPORTANCE_HIGH,
      ).apply {
        description = "Báo cuộc gọi MobileChat khi ứng dụng ở nền"
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        enableVibration(true)
        vibrationPattern = longArrayOf(0, 900, 450, 900)
        setSound(ringtone, AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build())
      })
    }

    val signal = payload.optJSONObject("signal") ?: JSONObject()
    val callerId = payload.optString("from")
    val participants = signal.optJSONArray("participants")
    var callerName = callerId
    if (participants != null) {
      for (index in 0 until participants.length()) {
        val participant = participants.optJSONObject(index) ?: continue
        if (participant.optString("id") == callerId) {
          callerName = participant.optString("name", callerId)
          break
        }
      }
    }
    val video = signal.optBoolean("video", false)
    val callId = signal.optString("callId")
    val launchIntent = Intent(context, MainActivity::class.java).apply {
      action = "com.mobilechat.action.OPEN_INCOMING_CALL"
      putExtra(CallKeepAliveService.EXTRA_PENDING_CALL, true)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pending = PendingIntent.getActivity(
      context,
      callId.hashCode(),
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, CHANNEL_ID)
      else Notification.Builder(context)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) builder.setTimeoutAfter(45_000L)
    val notification = builder
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(if (video) "Cuộc gọi video đến" else "Cuộc gọi thoại đến")
      .setContentText(callerName.ifBlank { "Có người đang gọi cho bạn" })
      .setCategory(Notification.CATEGORY_CALL)
      .setPriority(Notification.PRIORITY_MAX)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(pending)
      .setFullScreenIntent(pending, true)
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) notification.flags = notification.flags or Notification.FLAG_ONLY_ALERT_ONCE
    try { manager.notify(NOTIFICATION_ID, notification) } catch (_: SecurityException) { }
  }

  fun cancel(context: Context) {
    context.getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
  }
}

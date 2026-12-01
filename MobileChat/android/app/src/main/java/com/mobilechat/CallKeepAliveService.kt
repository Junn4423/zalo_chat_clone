package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class CallKeepAliveService : Service() {
  companion object {
    const val ACTION_START = "com.mobilechat.action.START_CALL_PRESENCE"
    const val ACTION_STOP = "com.mobilechat.action.STOP_CALL_PRESENCE"
    private const val CHANNEL_ID = "call-presence-v1"
    private const val NOTIFICATION_ID = 9053
  }

  override fun onCreate() {
    super.onCreate()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Sẵn sàng nhận cuộc gọi", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Giữ kết nối MobileChat để nhận cuộc gọi khi ứng dụng ở nền"
        setShowBadge(false)
      }
      getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        return START_NOT_STICKY
      }
      ACTION_START, null -> startPresence()
      else -> return START_NOT_STICKY
    }
    return START_STICKY
  }

  private fun startPresence() {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(this, MainActivity::class.java)
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pendingIntent = PendingIntent.getActivity(
      this,
      NOTIFICATION_ID,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL_ID)
      else Notification.Builder(this)
    val notification = builder
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("MobileChat đang chạy nền")
      .setContentText("Đang chờ tin nhắn và cuộc gọi đến")
      .setCategory(Notification.CATEGORY_SERVICE)
      .setOngoing(true)
      .setShowWhen(false)
      .setContentIntent(pendingIntent)
      .build()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: SecurityException) {
      stopSelf()
    }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Keep the call-presence service alive when the user dismisses the app task.
    super.onTaskRemoved(rootIntent)
  }

  override fun onBind(intent: Intent?): IBinder? = null
}

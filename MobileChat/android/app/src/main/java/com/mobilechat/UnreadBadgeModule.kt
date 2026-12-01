package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class UnreadBadgeModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatUnreadBadge"

  @ReactMethod
  fun setUnreadCount(rawCount: Double) {
    val appContext = reactApplicationContext
    val manager = appContext.getSystemService(NotificationManager::class.java) ?: return
    val count = rawCount.toInt().coerceAtLeast(0)
    val notificationId = 6414
    if (count == 0) {
      manager.cancel(notificationId)
      return
    }

    val channelId = "unread-count-v1"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(channelId) == null) {
      val channel = NotificationChannel(channelId, "Tin nhắn chưa đọc", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Giữ số tin nhắn chưa đọc trên biểu tượng MobileChat"
        setShowBadge(true)
      }
      manager.createNotificationChannel(channel)
    }

    val launchIntent = appContext.packageManager.getLaunchIntentForPackage(appContext.packageName)
      ?: Intent(appContext, MainActivity::class.java)
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pendingIntent = PendingIntent.getActivity(
      appContext,
      notificationId,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(appContext, channelId)
      else Notification.Builder(appContext)
    val notification = builder
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("MobileChat")
      .setContentText("$count tin nhắn chưa đọc")
      .setNumber(count)
      .setCategory(Notification.CATEGORY_MESSAGE)
      .setShowWhen(false)
      .setOnlyAlertOnce(true)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(pendingIntent)
      .build()
    try { manager.notify(notificationId, notification) } catch (_: SecurityException) { }
  }
}

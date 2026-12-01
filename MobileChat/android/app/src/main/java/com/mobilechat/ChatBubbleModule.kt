package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Person
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise

class ChatBubbleModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatBubble"

  @ReactMethod
  fun showBubble(roomId: String, title: String, preview: String, chatType: String, promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || roomId.isBlank()) { promise.resolve(false); return }
    val appContext = reactApplicationContext
    val manager = appContext.getSystemService(NotificationManager::class.java)
    if (manager == null) { promise.resolve(false); return }
    val channelId = "chat-bubbles-v2"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(channelId) == null) {
      val channel = NotificationChannel(channelId, "Bong bóng trò chuyện", NotificationManager.IMPORTANCE_HIGH)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) channel.setAllowBubbles(true)
      manager.createNotificationChannel(channel)
    }

    val safeTitle = title.ifBlank { "Cuộc trò chuyện" }.take(80)
    val safePreview = preview.ifBlank { "Bạn có tin nhắn mới" }.take(180)
    val shortcutId = "chat-${roomId.hashCode().toUInt().toString(16)}"
    val target = Intent(appContext, MainActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      data = Uri.parse("mobilechat://chat/${Uri.encode(roomId)}?type=${Uri.encode(chatType)}&title=${Uri.encode(safeTitle)}")
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val requestCode = roomId.hashCode()
    val pendingFlags = android.app.PendingIntent.FLAG_UPDATE_CURRENT or
      (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) android.app.PendingIntent.FLAG_MUTABLE else 0)
    val pendingIntent = android.app.PendingIntent.getActivity(appContext, requestCode, target, pendingFlags)
    val bubbleIcon = Icon.createWithResource(appContext, R.mipmap.ic_launcher)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val shortcut = ShortcutInfo.Builder(appContext, shortcutId)
        .setShortLabel(safeTitle.take(40))
        .setLongLived(true)
        .setIntent(target)
        .setIcon(bubbleIcon)
        .build()
      try { appContext.getSystemService(android.content.pm.ShortcutManager::class.java)?.pushDynamicShortcut(shortcut) } catch (_: Exception) { }
    }

    val self = Person.Builder().setName("MobileChat").setKey("mobilechat-self").build()
    val sender = Person.Builder().setName(safeTitle).setKey("chat-$roomId").build()
    val notificationBuilder = Notification.Builder(appContext, channelId)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(safeTitle)
      .setContentText(safePreview)
      .setCategory(Notification.CATEGORY_MESSAGE)
      .setStyle(Notification.MessagingStyle(self).addMessage(safePreview, System.currentTimeMillis(), sender))
      .setContentIntent(pendingIntent)
      .setAutoCancel(true)
      .setShowWhen(true)
      .setWhen(System.currentTimeMillis())

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) notificationBuilder.setShortcutId(shortcutId)

    val bubble = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      Notification.BubbleMetadata.Builder(shortcutId)
        .setIcon(bubbleIcon)
        .setDesiredHeight(640)
        .setAutoExpandBubble(false)
        .setSuppressNotification(false)
        .build()
    } else {
      Notification.BubbleMetadata.Builder(pendingIntent, bubbleIcon)
        .setDesiredHeight(640)
        .setAutoExpandBubble(false)
        .setSuppressNotification(false)
        .build()
    }
    notificationBuilder.setBubbleMetadata(bubble)
    try {
      manager.notify(requestCode, notificationBuilder.build())
      promise.resolve(manager.areBubblesAllowed() && manager.getNotificationChannel(channelId)?.canBubble() == true)
    } catch (_: Exception) { promise.resolve(false) }
  }

  @ReactMethod
  fun dismissBubble(roomId: String) {
    val manager = reactApplicationContext.getSystemService(NotificationManager::class.java) ?: return
    manager.cancel(roomId.hashCode())
  }

  @ReactMethod
  fun openBubbleSettings() {
    val appContext = reactApplicationContext
    val intent = when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> Intent(Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
        .putExtra(Settings.EXTRA_CHANNEL_ID, "chat-bubbles-v2")
      else -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, appContext.packageName)
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { appContext.startActivity(intent) } catch (_: Exception) { }
  }
}

package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class CallAudioModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val handler = Handler(Looper.getMainLooper())
  private var ringtone: Ringtone? = null
  private var toneGenerator: ToneGenerator? = null
  private var activeMode: String? = null
  private var toneTask: Runnable? = null
  private val callNotificationId = 9054
  private val callChannelId = "incoming-calls-v2"

  override fun getName(): String = "MobileChatCallAudio"

  @ReactMethod
  fun start(mode: String) {
    handler.post {
      stopPlayback()
      activeMode = mode
      if (mode == "incoming") playIncomingRingtone()
      else if (mode == "outgoing_online" || mode == "outgoing_offline") playOutgoingTone(mode)
    }
  }

  @ReactMethod
  fun stop() {
    handler.post {
      stopPlayback()
      resetAudioRoute()
    }
  }

  @ReactMethod
  fun setSpeakerphone(enabled: Boolean) {
    handler.post {
      val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@post
      audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val wantedType = if (enabled) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
        val device = audioManager.availableCommunicationDevices.firstOrNull { it.type == wantedType }
        if (device != null) audioManager.setCommunicationDevice(device) else audioManager.clearCommunicationDevice()
      } else {
        @Suppress("DEPRECATION")
        run { audioManager.isSpeakerphoneOn = enabled }
      }
    }
  }

  @ReactMethod
  fun showIncomingCall(callerName: String, video: Boolean, useFullScreen: Boolean) {
    handler.post {
      val context = reactApplicationContext
      val manager = context.getSystemService(NotificationManager::class.java) ?: return@post
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(callChannelId) == null) {
        val channel = NotificationChannel(callChannelId, "Cuộc gọi đến", NotificationManager.IMPORTANCE_HIGH).apply {
          description = "Thông báo cuộc gọi MobileChat"
          setSound(null, AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build())
          enableVibration(true)
          setShowBadge(true)
        }
        manager.createNotificationChannel(channel)
      }
      val launchIntent = Intent(context, MainActivity::class.java).apply {
        action = "com.mobilechat.action.OPEN_INCOMING_CALL"
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
      }
      val pending = PendingIntent.getActivity(
        context,
        callNotificationId,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(context, callChannelId)
        else Notification.Builder(context)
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
        .setFullScreenIntent(if (useFullScreen) pending else null, useFullScreen)
        .build()
      try { manager.notify(callNotificationId, notification) } catch (_: SecurityException) { }
    }
  }

  @ReactMethod
  fun dismissIncomingCall() {
    handler.post {
      reactApplicationContext.getSystemService(NotificationManager::class.java)?.cancel(callNotificationId)
    }
  }

  private fun resetAudioRoute() {
    val audioManager = reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) audioManager.clearCommunicationDevice()
    else {
      @Suppress("DEPRECATION")
      run { audioManager.isSpeakerphoneOn = false }
    }
    audioManager.mode = AudioManager.MODE_NORMAL
  }

  private fun playIncomingRingtone() {
    try {
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        ?: return
      ringtone = RingtoneManager.getRingtone(reactApplicationContext, uri)
      ringtone?.audioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) ringtone?.isLooping = true
      ringtone?.play()
    } catch (_: Exception) {
      stopPlayback()
    }
  }

  private fun playOutgoingTone(mode: String) {
    try {
      toneGenerator = ToneGenerator(AudioManager.STREAM_RING, 78)
      val task = object : Runnable {
        override fun run() {
          if (activeMode != mode) return
          val generator = toneGenerator ?: return
          if (mode == "outgoing_online") {
            generator.startTone(ToneGenerator.TONE_SUP_RINGTONE, 1800)
            handler.postDelayed(this, 4000)
          } else {
            generator.startTone(ToneGenerator.TONE_SUP_CALL_WAITING, 420)
            handler.postDelayed(this, 1450)
          }
        }
      }
      toneTask = task
      handler.post(task)
    } catch (_: Exception) {
      stopPlayback()
    }
  }

  private fun stopPlayback() {
    activeMode = null
    toneTask?.let(handler::removeCallbacks)
    toneTask = null
    try { ringtone?.stop() } catch (_: Exception) { }
    ringtone = null
    try { toneGenerator?.stopTone() } catch (_: Exception) { }
    try { toneGenerator?.release() } catch (_: Exception) { }
    toneGenerator = null
  }

  override fun invalidate() {
    stopPlayback()
    resetAudioRoute()
    super.invalidate()
  }
}

package com.mobilechat

import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class CallAudioModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val handler = Handler(Looper.getMainLooper())
  private var ringtone: Ringtone? = null
  private var toneGenerator: ToneGenerator? = null
  private var activeMode: String? = null
  private var toneTask: Runnable? = null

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
    handler.post { stopPlayback() }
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
    super.invalidate()
  }
}

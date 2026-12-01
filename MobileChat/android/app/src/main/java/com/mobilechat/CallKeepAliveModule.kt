package com.mobilechat

import android.content.Intent
import android.os.Build
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class CallKeepAliveModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatCallKeepAlive"

  @ReactMethod
  fun start(promise: Promise) {
    val intent = Intent(reactApplicationContext, CallKeepAliveService::class.java).setAction(CallKeepAliveService.ACTION_START)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ContextCompat.startForegroundService(reactApplicationContext, intent)
      else reactApplicationContext.startService(intent)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("CALL_PRESENCE_START_FAILED", error.message ?: "Không khởi động được dịch vụ cuộc gọi nền")
    }
  }

  @ReactMethod
  fun stop() {
    val intent = Intent(reactApplicationContext, CallKeepAliveService::class.java).setAction(CallKeepAliveService.ACTION_STOP)
    try { reactApplicationContext.startService(intent) } catch (_: Exception) { reactApplicationContext.stopService(intent) }
  }
}

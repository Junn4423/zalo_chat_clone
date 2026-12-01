package com.mobilechat

import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging

class CallKeepAliveModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatCallKeepAlive"

  @ReactMethod
  fun start(token: String, userId: String, sessionJson: String, promise: Promise) {
    val intent = Intent(reactApplicationContext, CallKeepAliveService::class.java).setAction(CallKeepAliveService.ACTION_START)
      .putExtra("token", token)
      .putExtra("user_id", userId)
      .putExtra("session_json", sessionJson)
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
    CallSessionVault.clear(reactApplicationContext)
    try { reactApplicationContext.startService(intent) } catch (_: Exception) { reactApplicationContext.stopService(intent) }
  }

  @ReactMethod
  fun setAppActive(active: Boolean) {
    reactApplicationContext.getSharedPreferences("mobilechat_call_session", android.content.Context.MODE_PRIVATE)
      .edit()
      .putBoolean("app_active", active)
      .putLong("app_active_at", System.currentTimeMillis())
      .apply()
    val intent = Intent(reactApplicationContext, CallKeepAliveService::class.java)
      .setAction(CallKeepAliveService.ACTION_APP_STATE)
      .putExtra(CallKeepAliveService.EXTRA_APP_ACTIVE, active)
    try {
      reactApplicationContext.startService(intent)
    } catch (_: Exception) { }
  }

  @ReactMethod
  fun consumePendingIncomingCall(promise: Promise) {
    val prefs = reactApplicationContext.getSharedPreferences("mobilechat_call_session", android.content.Context.MODE_PRIVATE)
    val pending = prefs.getString("pending_invite", null)
    prefs.edit().remove("pending_invite").apply()
    promise.resolve(pending)
  }

  @ReactMethod
  fun getSession(promise: Promise) {
    promise.resolve(CallSessionVault.read(reactApplicationContext)?.optString("sessionJson"))
  }

  @ReactMethod
  fun shouldRestoreCallSession(promise: Promise) {
    val currentIntent = reactApplicationContext.currentActivity?.intent
    val shouldRestore = currentIntent?.getBooleanExtra(CallKeepAliveService.EXTRA_PENDING_CALL, false) ?: false
    if (shouldRestore) currentIntent?.putExtra(CallKeepAliveService.EXTRA_PENDING_CALL, false)
    promise.resolve(shouldRestore)
  }

  @ReactMethod
  fun getFirebaseToken(promise: Promise) {
    if (FirebaseApp.getApps(reactApplicationContext).isEmpty()) {
      promise.resolve(null)
      return
    }
    FirebaseMessaging.getInstance().token
      .addOnSuccessListener { token -> promise.resolve(token) }
      .addOnFailureListener { error -> promise.reject("FCM_TOKEN_FAILED", error.message, error) }
  }

  @ReactMethod
  fun requestBackgroundCallExemption(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
      promise.resolve(true)
      return
    }
    val context = reactApplicationContext
    val powerManager = context.getSystemService(PowerManager::class.java)
    if (powerManager?.isIgnoringBatteryOptimizations(context.packageName) == true) {
      promise.resolve(true)
      return
    }
    val preferences = context.getSharedPreferences("mobilechat_call_settings", android.content.Context.MODE_PRIVATE)
    if (preferences.getBoolean("battery_exemption_prompted", false)) {
      promise.resolve(false)
      return
    }
    try {
      val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS)
        .setData(Uri.parse("package:${context.packageName}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      preferences.edit().putBoolean("battery_exemption_prompted", true).apply()
      promise.resolve(false)
    } catch (error: Exception) {
      promise.reject("CALL_BATTERY_SETTINGS_FAILED", error.message, error)
    }
  }

  @ReactMethod
  fun dismissIncomingCall(callId: String) {
    val intent = Intent(reactApplicationContext, CallKeepAliveService::class.java)
      .setAction(CallKeepAliveService.ACTION_DISMISS_CALL)
      .putExtra(CallKeepAliveService.EXTRA_CALL_ID, callId)
    try { ContextCompat.startForegroundService(reactApplicationContext, intent) } catch (_: Exception) { }
  }
}

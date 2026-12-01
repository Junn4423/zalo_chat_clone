package com.mobilechat

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Keeps a lightweight authenticated call-invitation poll alive after task dismissal. */
class CallKeepAliveService : Service() {
  companion object {
    const val ACTION_START = "com.mobilechat.action.START_CALL_PRESENCE"
    const val ACTION_STOP = "com.mobilechat.action.STOP_CALL_PRESENCE"
    const val ACTION_APP_STATE = "com.mobilechat.action.CALL_APP_STATE"
    const val ACTION_DISMISS_CALL = "com.mobilechat.action.DISMISS_BACKGROUND_CALL"
    const val EXTRA_APP_ACTIVE = "app_active"
    const val EXTRA_CALL_ID = "call_id"
    const val EXTRA_PENDING_CALL = "mobilechat_pending_call"
    private const val CHANNEL_ID = "incoming-calls-background-v1"
    private const val SESSION_PREFS = "mobilechat_call_session"
    private const val PENDING_INVITE = "pending_invite"
    private const val DISMISSED_CALL = "dismissed_call"
    private const val NOTIFICATION_ID = 9060
    private const val TAG = "MobileChatCallPresence"
    private const val API_URL = "https://login.sof.com.vn/mobilechat-api/api/calls/pending"
    private const val POLL_INTERVAL_MS = 4000L
  }

  private val handler = Handler(Looper.getMainLooper())
  @Volatile private var appActive = false
  @Volatile private var destroyed = false
  private var activeNotificationCallId = ""
  private var pollThreadRunning = false
  private var pollCount = 0
  private val pollTask = object : Runnable {
    override fun run() {
      if (destroyed) return
      if (appActive || pollThreadRunning) {
        if (pollCount++ % 15 == 0) Log.i(TAG, "Call polling paused: appActive=$appActive, pollBusy=$pollThreadRunning")
        handler.postDelayed(this, POLL_INTERVAL_MS)
        return
      }
      val session = CallSessionVault.read(this@CallKeepAliveService)
      val token = session?.optString("token").orEmpty()
      if (token.isBlank()) {
        if (pollCount++ % 15 == 0) Log.w(TAG, "Skipping call poll: no saved session token")
        handler.postDelayed(this, POLL_INTERVAL_MS * 2)
        return
      }
      pollThreadRunning = true
      Thread {
        try {
          pollPendingInvites(token)
        } finally {
          pollThreadRunning = false
          handler.postDelayed(this, POLL_INTERVAL_MS)
        }
      }.start()
    }
  }

  override fun onCreate() {
    super.onCreate()
    createChannels()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        destroyed = true
        handler.removeCallbacks(pollTask)
        CallSessionVault.clear(this)
        getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
        return START_NOT_STICKY
      }
      ACTION_APP_STATE -> {
        startPresence()
        appActive = intent?.getBooleanExtra(EXTRA_APP_ACTIVE, false) ?: false
        Log.i(TAG, "App state changed: active=$appActive")
        getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).edit()
          .putBoolean("app_active", appActive)
          .putLong("app_active_at", System.currentTimeMillis())
          .apply()
        if (appActive) getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
        schedulePolling(250L)
        return START_STICKY
      }
      ACTION_DISMISS_CALL -> {
        startPresence()
        val id = intent?.getStringExtra(EXTRA_CALL_ID).orEmpty()
        val preferences = getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE)
        preferences.edit().putString(DISMISSED_CALL, id).apply()
        if (activeNotificationCallId == id) {
          activeNotificationCallId = ""
          getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
        }
        return START_STICKY
      }
      ACTION_START, null -> {
        if (intent == null) appActive = false
        val startIntent = intent
        if (startIntent != null) {
          val token = startIntent.getStringExtra("token").orEmpty()
          val userId = startIntent.getStringExtra("user_id").orEmpty()
          val sessionJson = startIntent.getStringExtra("session_json").orEmpty()
          if (token.isNotBlank() && userId.isNotBlank() && sessionJson.isNotBlank()) {
            CallSessionVault.save(this, token, userId, sessionJson)
          }
        }
        startPresence()
        schedulePolling(1500L)
        return START_STICKY
      }
      else -> return START_NOT_STICKY
    }
  }

  private fun createChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) == null) {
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
    if (manager.getNotificationChannel("call-presence-v1") == null) {
      manager.createNotificationChannel(NotificationChannel(
        "call-presence-v1",
        "Sẵn sàng nhận cuộc gọi",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Kết nối MobileChat để nhận lời gọi khi ứng dụng ở nền"
        setShowBadge(false)
      })
    }
  }

  private fun startPresence() {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(this, MainActivity::class.java)
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    val pendingIntent = PendingIntent.getActivity(
      this,
      9053,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, "call-presence-v1")
      else Notification.Builder(this)
    val notification = builder
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("MobileChat đang chờ cuộc gọi")
      .setContentText("Duy trì kết nối nền để nhận cuộc gọi khi màn hình tắt")
      .setCategory(Notification.CATEGORY_SERVICE)
      .setOngoing(true)
      .setShowWhen(false)
      .setContentIntent(pendingIntent)
      .build()
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID - 1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(NOTIFICATION_ID - 1, notification)
      }
    } catch (_: SecurityException) {
      stopSelf()
    }
  }

  private fun schedulePolling(delay: Long) {
    handler.removeCallbacks(pollTask)
    handler.postDelayed(pollTask, delay)
  }

  private fun pollPendingInvites(token: String) {
    var connection: HttpURLConnection? = null
    try {
      connection = (URL(API_URL).openConnection() as HttpURLConnection).apply {
        requestMethod = "GET"
        connectTimeout = 5000
        readTimeout = 5000
        setRequestProperty("Authorization", "Bearer $token")
        setRequestProperty("Accept", "application/json")
        setRequestProperty("Cache-Control", "no-cache")
      }
      val status = connection.responseCode
      if (status !in 200..299) {
        Log.w(TAG, "Pending-call poll failed: HTTP $status")
        return
      }
      val response = connection.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
      val invites = JSONObject(response).optJSONArray("invites")
      val invitation = if (invites != null && invites.length() > 0) invites.optJSONObject(0) else null
      if (invitation == null) {
        if (pollCount++ % 15 == 0) Log.i(TAG, "Call poll active: no pending invitations")
        clearPendingInvite()
        return
      }
      val payload = JSONObject()
        .put("roomId", invitation.optString("roomId"))
        .put("from", invitation.optString("from"))
        .put("signal", invitation.optJSONObject("signal") ?: JSONObject())
      val signal = payload.optJSONObject("signal") ?: JSONObject()
      val callId = signal.optString("callId")
      if (callId.isBlank()) return
      Log.i(TAG, "Received pending call invitation")
      val preferences = getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE)
      preferences.edit().putString(PENDING_INVITE, payload.toString()).apply()
      val dismissedId = preferences.getString(DISMISSED_CALL, "").orEmpty()
      if (!appActive && dismissedId != callId && activeNotificationCallId != callId) {
        activeNotificationCallId = callId
        showIncomingCall(payload, callId)
      }
    } catch (error: Exception) {
      // Retry at the next interval; missed Wi-Fi does not stop the foreground service.
      Log.w(TAG, "Pending-call poll error: ${error.javaClass.simpleName}")
    } finally {
      connection?.disconnect()
    }
  }

  private fun clearPendingInvite() {
    activeNotificationCallId = ""
    getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE)
      .edit()
      .remove(PENDING_INVITE)
      .remove(DISMISSED_CALL)
      .apply()
    getSystemService(NotificationManager::class.java)?.cancel(NOTIFICATION_ID)
  }

  private fun showIncomingCall(payload: JSONObject, callId: String) {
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
    val launchIntent = Intent(this, MainActivity::class.java).apply {
      action = "com.mobilechat.action.OPEN_INCOMING_CALL"
      putExtra(EXTRA_PENDING_CALL, true)
      flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
    }
    val pending = PendingIntent.getActivity(
      this,
      callId.hashCode(),
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val ringtone = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL_ID)
      else Notification.Builder(this)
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
      .setSound(ringtone)
      .setVibrate(longArrayOf(0, 900, 450, 900))
      .setContentIntent(pending)
      .setFullScreenIntent(pending, true)
      .build()
    try { getSystemService(NotificationManager::class.java)?.notify(NOTIFICATION_ID, notification) }
    catch (_: SecurityException) { }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    appActive = false
    Log.i(TAG, "App task dismissed; keeping background call service running")
    getSharedPreferences(SESSION_PREFS, Context.MODE_PRIVATE).edit()
      .putBoolean("app_active", false)
      .putLong("app_active_at", System.currentTimeMillis())
      .apply()
    schedulePolling(1000L)
    super.onTaskRemoved(rootIntent)
  }

  override fun onDestroy() {
    destroyed = true
    handler.removeCallbacks(pollTask)
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}

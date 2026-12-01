package com.mobilechat

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONArray
import org.json.JSONObject

class MobileChatMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    getSharedPreferences("mobilechat_call_session", MODE_PRIVATE)
      .edit()
      .putString("fcm_token", token)
      .apply()
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    if (data["type"] != "incoming_call") return
    // Old server-side device tokens can still receive pushes after logout.
    // The encrypted native session is the source of truth for showing a call.
    if (CallSessionVault.read(this) == null) return
    val signal = JSONObject()
      .put("kind", "invite")
      .put("callId", data["callId"].orEmpty())
      .put("video", data["video"] == "true")
      .put("group", data["group"] == "true")
      .put("participants", parseParticipants(data["participants"]))
    val payload = JSONObject()
      .put("roomId", data["roomId"].orEmpty())
      .put("from", data["from"].orEmpty())
      .put("signal", signal)
    if (payload.optString("roomId").isBlank() || signal.optString("callId").isBlank()) return
    val preferences = getSharedPreferences("mobilechat_call_session", MODE_PRIVATE)
    preferences
      .edit()
      .putString("pending_invite", payload.toString())
      .apply()
    val callId = signal.optString("callId")
    val recentlyActive = preferences.getBoolean("app_active", false) &&
      System.currentTimeMillis() - preferences.getLong("app_active_at", 0L) < 15_000L
    if (!recentlyActive && preferences.getString("dismissed_call", "") != callId) {
      IncomingCallNotification.show(this, payload)
    }
  }

  private fun parseParticipants(json: String?): JSONArray {
    if (json.isNullOrBlank()) return JSONArray()
    return try { JSONArray(json) } catch (_: Exception) { JSONArray() }
  }
}

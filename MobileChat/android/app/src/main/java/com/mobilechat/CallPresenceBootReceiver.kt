package com.mobilechat

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.content.ContextCompat

/** Restores background call reachability after reboot or an app update. */
class CallPresenceBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent?) {
    if (intent?.action != Intent.ACTION_BOOT_COMPLETED && intent?.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    if (CallSessionVault.read(context) == null) return

    val serviceIntent = Intent(context, CallKeepAliveService::class.java)
      .setAction(CallKeepAliveService.ACTION_START)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ContextCompat.startForegroundService(context, serviceIntent)
      else context.startService(serviceIntent)
    } catch (_: Exception) {
      // Android may defer a background start; the next app launch starts the service again.
    }
  }
}

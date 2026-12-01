package com.mobilechat

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Stores the active call session encrypted with an Android Keystore key. */
object CallSessionVault {
  private const val PREFS = "mobilechat_call_session"
  private const val ENCRYPTED_SESSION = "encrypted_session"
  private const val KEY_ALIAS = "mobilechat_call_session_key_v1"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"

  fun save(context: Context, token: String, userId: String, sessionJson: String) {
    val secret = JSONObject()
      .put("token", token)
      .put("userId", userId)
      .put("sessionJson", sessionJson)
      .toString()
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    val encrypted = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
    val combined = cipher.iv + encrypted
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .edit()
      .putString(ENCRYPTED_SESSION, Base64.encodeToString(combined, Base64.NO_WRAP))
      .apply()
  }

  fun read(context: Context): JSONObject? {
    val encoded = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString(ENCRYPTED_SESSION, null) ?: return null
    return try {
      val combined = Base64.decode(encoded, Base64.NO_WRAP)
      if (combined.size <= 12) return null
      val iv = combined.copyOfRange(0, 12)
      val encrypted = combined.copyOfRange(12, combined.size)
      val cipher = Cipher.getInstance(TRANSFORMATION)
      cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
      JSONObject(String(cipher.doFinal(encrypted), Charsets.UTF_8))
    } catch (_: Exception) {
      clear(context)
      null
    }
  }

  fun clear(context: Context) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }

  private fun getOrCreateKey(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null) as? SecretKey
    if (existing != null) return existing

    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build(),
    )
    return generator.generateKey()
  }
}

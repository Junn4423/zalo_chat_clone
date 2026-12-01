package com.mobilechat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlin.math.max
import kotlin.math.min

class AvatarImageModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatAvatarImage"

  @ReactMethod
  fun compressForAvatar(imageUri: String, maxBytes: Double, promise: Promise) {
    var decoded: Bitmap? = null
    var flattened: Bitmap? = null
    try {
      val uri = Uri.parse(imageUri)
      val resolver = reactApplicationContext.contentResolver
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      val boundsStream = resolver.openInputStream(uri)
        ?: throw IllegalArgumentException("Không đọc được ảnh đã chọn")
      boundsStream.use { BitmapFactory.decodeStream(it, null, bounds) }
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw IllegalArgumentException("Ảnh không hợp lệ")

      var sample = 1
      while (max(bounds.outWidth / sample, bounds.outHeight / sample) > 1536) sample *= 2
      val options = BitmapFactory.Options().apply { inSampleSize = sample; inPreferredConfig = Bitmap.Config.ARGB_8888 }
      decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
        ?: throw IllegalArgumentException("Không giải mã được ảnh")

      val orientation = try {
        resolver.openInputStream(uri)?.use { stream ->
          ExifInterface(stream).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        } ?: ExifInterface.ORIENTATION_NORMAL
      } catch (_: Exception) {
        ExifInterface.ORIENTATION_NORMAL
      }
      val transform = Matrix()
      when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> transform.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> transform.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> { transform.setRotate(180f); transform.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_TRANSPOSE -> { transform.setRotate(90f); transform.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_90 -> transform.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> { transform.setRotate(-90f); transform.postScale(-1f, 1f) }
        ExifInterface.ORIENTATION_ROTATE_270 -> transform.setRotate(270f)
      }
      if (!transform.isIdentity) {
        val oriented = Bitmap.createBitmap(decoded!!, 0, 0, decoded!!.width, decoded!!.height, transform, true)
        decoded?.recycle()
        decoded = oriented
      }

      var edge = 768
      val targetBytes = min(maxBytes.toLong().coerceAtLeast(128 * 1024L), 512 * 1024L)
      var jpeg: ByteArray? = null
      while (edge >= 192 && jpeg == null) {
        val ratio = min(1f, edge.toFloat() / max(decoded.width, decoded.height).toFloat())
        val width = max(1, (decoded.width * ratio).toInt())
        val height = max(1, (decoded.height * ratio).toInt())
        val scaled = if (width == decoded.width && height == decoded.height) decoded else Bitmap.createScaledBitmap(decoded, width, height, true)
        flattened = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        Canvas(flattened!!).apply { drawColor(Color.WHITE); drawBitmap(scaled, 0f, 0f, null) }
        if (scaled !== decoded) scaled.recycle()

        for (quality in listOf(82, 72, 62, 52, 42, 32)) {
          val buffer = ByteArrayOutputStream()
          flattened!!.compress(Bitmap.CompressFormat.JPEG, quality, buffer)
          val candidate = buffer.toByteArray()
          buffer.close()
          if (candidate.size.toLong() <= targetBytes) { jpeg = candidate; break }
        }
        flattened?.recycle()
        flattened = null
        edge = (edge * 0.82f).toInt()
      }
      if (jpeg == null) throw IllegalArgumentException("Ảnh vẫn vượt giới hạn sau khi nén")

      val directory = File(reactApplicationContext.cacheDir, "avatars")
      if (!directory.exists() && !directory.mkdirs()) throw IllegalStateException("Không tạo được thư mục cache ảnh")
      val output = File(directory, "avatar-${UUID.randomUUID()}.jpg")
      output.writeBytes(jpeg!!)
      val result = Arguments.createMap().apply {
        putString("uri", Uri.fromFile(output).toString())
        putString("name", output.name)
        putString("type", "image/jpeg")
        putDouble("size", output.length().toDouble())
      }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("AVATAR_COMPRESSION_FAILED", error.message ?: "Không nén được ảnh")
    } finally {
      flattened?.recycle()
      decoded?.recycle()
    }
  }
}

package com.mobilechat

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

class MobileChatFileViewerModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName(): String = "MobileChatFileViewer"

  @ReactMethod
  fun openFile(uriValue: String, mimeType: String?, promise: Promise) {
    try {
      val uri = Uri.parse(uriValue)
      val file = if (uri.scheme == "file") File(uri.path ?: "") else File(uriValue)
      if (!file.isFile || !file.exists()) throw IllegalArgumentException("Tệp không còn tồn tại trên thiết bị.")

      val extension = file.extension.lowercase()
      val resolvedMimeType = mimeType
        ?.takeIf { it.isNotBlank() && it != "application/octet-stream" }
        ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)
        ?: "application/octet-stream"
      val contentUri = FileProvider.getUriForFile(
        reactApplicationContext,
        "${reactApplicationContext.packageName}.fileprovider",
        file,
      )
      val viewIntent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(contentUri, resolvedMimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      val chooser = Intent.createChooser(viewIntent, "Mở tệp").apply {
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }

      val activity = currentActivity
      if (activity != null) activity.startActivity(chooser)
      else reactApplicationContext.startActivity(chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      promise.resolve(true)
    } catch (error: ActivityNotFoundException) {
      promise.reject("NO_FILE_VIEWER", "Không có ứng dụng hỗ trợ loại tệp này.", error)
    } catch (error: Exception) {
      promise.reject("FILE_OPEN_FAILED", error.message ?: "Không thể mở tệp.", error)
    }
  }
}

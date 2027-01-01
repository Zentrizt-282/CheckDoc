package com.checkdoc.app.util

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.checkdoc.app.BuildConfig
import com.checkdoc.app.R
import com.checkdoc.app.model.DocumentEntry
import java.io.File

/** Открытие документа во внешнем приложении через FileProvider. */
object FileOpener {

    fun openExternally(context: Context, entry: DocumentEntry, file: File): Boolean {
        return try {
            if (!file.isFile) return false
            val uri = FileProvider.getUriForFile(
                context,
                "${BuildConfig.APPLICATION_ID}.fileprovider",
                file
            )
            val mime = DocumentTypes.mimeForExtension(entry.extension)
            val viewIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                clipData = ClipData.newRawUri(entry.name, uri)
            }
            val chooser = Intent.createChooser(viewIntent, context.getString(R.string.open_in_another_app)).apply {
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                if (context !is Activity) addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(chooser)
            true
        } catch (_: Exception) {
            false
        }
    }
}

package com.checkdoc.app.ui.viewer

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Обёртка над PdfRenderer: рендер страниц строго последовательно в одном фоновом потоке,
 * потому что PdfRenderer не потокобезопасен. Колбэк [renderPage] вызывается в этом же потоке.
 */
class PdfPageRenderer(file: File) : Closeable {

    private val descriptor: ParcelFileDescriptor =
        ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    private val renderer: PdfRenderer

    val pageCount: Int

    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "checkdoc-pdf-render").apply { isDaemon = true }
    }
    private val lock = Any()

    @Volatile
    private var closed = false

    init {
        try {
            renderer = PdfRenderer(descriptor)
            pageCount = renderer.pageCount
        } catch (t: Throwable) {
            try {
                descriptor.close()
            } catch (_: IOException) {
            }
            throw t
        }
    }

    /**
     * Рендерит страницу [index] шириной [targetWidth] пикселей (высота — по пропорциям страницы).
     * При ошибке или закрытии рендерера колбэк получает null.
     */
    fun renderPage(index: Int, targetWidth: Int, onResult: (Bitmap?) -> Unit) {
        if (closed) {
            onResult(null)
            return
        }
        try {
            executor.execute {
                val bitmap = try {
                    synchronized(lock) {
                        if (closed || index !in 0 until pageCount) {
                            null
                        } else {
                            renderer.openPage(index).use { page ->
                                val width = max(1, targetWidth)
                                val height = max(1, (width.toFloat() * page.height / page.width).roundToInt())
                                val result = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
                                result.eraseColor(Color.WHITE)
                                page.render(result, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                                result
                            }
                        }
                    }
                } catch (_: Throwable) {
                    null
                }
                onResult(bitmap)
            }
        } catch (_: RejectedExecutionException) {
            onResult(null)
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        try {
            executor.execute {
                synchronized(lock) {
                    try {
                        renderer.close()
                    } catch (_: Throwable) {
                    }
                    try {
                        descriptor.close()
                    } catch (_: Throwable) {
                    }
                }
            }
        } catch (_: RejectedExecutionException) {
        }
        executor.shutdown()
    }
}

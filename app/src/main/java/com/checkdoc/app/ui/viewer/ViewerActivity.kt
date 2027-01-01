package com.checkdoc.app.ui.viewer

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.isVisible
import androidx.viewpager2.widget.ViewPager2
import com.checkdoc.app.BuildConfig
import com.checkdoc.app.CheckDocApp
import com.checkdoc.app.R
import com.checkdoc.app.data.DocumentRepository
import com.checkdoc.app.databinding.ActivityViewerBinding
import com.checkdoc.app.model.DocumentEntry
import com.checkdoc.app.util.DocumentTypes
import com.checkdoc.app.util.FileOpener
import com.checkdoc.app.util.Formatters
import com.checkdoc.app.util.ViewerType
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FileInputStream
import java.io.IOException
import java.util.Locale

/**
 * Экран просмотра документа. PDF рендерится нативно (PdfRenderer + ViewPager2),
 * офисные и текстовые форматы — в WebView с локальными офлайн-движками из assets/viewer.
 */
class ViewerActivity : AppCompatActivity() {

    private lateinit var binding: ActivityViewerBinding
    private lateinit var repository: DocumentRepository

    private var entry: DocumentEntry? = null
    private var webView: WebView? = null
    private var pdfRenderer: PdfPageRenderer? = null
    private var currentViewerType: String? = null

    private val mainHandler = Handler(Looper.getMainLooper())
    private var destroyWebViewRunnable: Runnable? = null

    private var contentReady = false
    private var destroyed = false
    private var timeoutRunnable: Runnable? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityViewerBinding.inflate(layoutInflater)
        setContentView(binding.root)

        repository = (application as CheckDocApp).repository
        val document = intent.getStringExtra(EXTRA_DOCUMENT_ID)?.let { repository.get(it) }
        if (document == null) {
            finish()
            return
        }
        entry = document

        setupToolbar(document)
        binding.openExternalButton.setOnClickListener { openExternally() }

        val kind = DocumentTypes.kindFor(document.extension)
        when (kind?.viewerType) {
            ViewerType.PDF -> openPdf(document)
            null, ViewerType.UNSUPPORTED -> showError(
                title = getString(R.string.viewer_unsupported_title),
                message = getString(R.string.viewer_unsupported_message, document.extension.uppercase(Locale.ROOT)),
                showExternal = true
            )
            else -> openWebDocument(document, kind.viewerType.jsType!!)
        }
    }

    private fun setupToolbar(document: DocumentEntry) {
        binding.toolbar.setNavigationOnClickListener { onBackPressedDispatcher.onBackPressed() }
        binding.toolbar.title = document.name
        updateToolbarSubtitle(document)
        binding.toolbar.inflateMenu(R.menu.menu_viewer)
        binding.toolbar.menu.findItem(R.id.action_edit)?.isVisible =
            DocumentTypes.isEditable(document.extension)
        binding.toolbar.setOnMenuItemClickListener { item ->
            when (item.itemId) {
                R.id.action_edit -> {
                    startEditing()
                    true
                }
                R.id.action_open_external -> {
                    openExternally()
                    true
                }
                else -> false
            }
        }
    }

    private fun updateToolbarSubtitle(document: DocumentEntry) {
        binding.toolbar.subtitle = buildString {
            append(document.extension.uppercase(Locale.ROOT))
            append(" · ")
            append(Formatters.formatSize(document.size))
        }
    }

    // ---------------------------------------------------------------------------------------------
    // PDF
    // ---------------------------------------------------------------------------------------------

    private fun openPdf(document: DocumentEntry) {
        showPdfLoading()
        try {
            val file = repository.documentFile(document)
            if (!file.isFile) throw IOException("Файл не найден")
            val renderer = PdfPageRenderer(file)
            pdfRenderer = renderer
            val pageCount = renderer.pageCount
            if (pageCount <= 0) throw IOException("В PDF нет страниц")

            binding.toolbar.subtitle = buildString {
                append("PDF · ")
                append(Formatters.pagesLabel(pageCount))
                append(" · ")
                append(Formatters.formatSize(document.size))
            }

            val targetWidth = resources.displayMetrics.widthPixels.coerceIn(1080, 1440)
            val adapter = PdfPageAdapter(
                renderer = renderer,
                targetWidth = targetWidth,
                onFirstPageRendered = {
                    if (!destroyed) {
                        contentReady = true
                        binding.viewerProgress.isVisible = false
                    }
                },
                onPageFailed = {
                    if (!destroyed && !contentReady) {
                        showError(
                            title = getString(R.string.pdf_error_title),
                            message = getString(R.string.pdf_error_message),
                            showExternal = true
                        )
                    }
                },
                onZoomChanged = { zoomed ->
                    binding.pdfPager.isUserInputEnabled = !zoomed
                }
            )

            binding.pdfPager.adapter = adapter
            binding.pdfPager.offscreenPageLimit = 1
            binding.pdfPager.isUserInputEnabled = true
            binding.pdfPager.registerOnPageChangeCallback(object : ViewPager2.OnPageChangeCallback() {
                override fun onPageSelected(position: Int) {
                    updatePageIndicator(position, pageCount)
                    binding.pdfPager.isUserInputEnabled = true
                }
            })
            updatePageIndicator(0, pageCount)

            binding.webContainer.isVisible = false
            binding.errorState.isVisible = false
            binding.pdfPager.isVisible = true
            binding.pageIndicator.isVisible = true
            binding.viewerProgress.isVisible = true
        } catch (_: SecurityException) {
            // PDF защищён паролем: нативный PdfRenderer такие файлы не открывает,
            // показываем их через pdf.js в WebView с формой ввода пароля.
            openWebDocument(document, "pdf")
        } catch (_: Exception) {
            showError(
                title = getString(R.string.pdf_error_title),
                message = getString(R.string.pdf_error_message),
                showExternal = true
            )
        }
    }

    private fun showPdfLoading() {
        binding.webContainer.isVisible = false
        binding.errorState.isVisible = false
        binding.pdfPager.isVisible = false
        binding.pageIndicator.isVisible = false
        binding.viewerProgress.isVisible = true
    }

    private fun updatePageIndicator(position: Int, pageCount: Int) {
        binding.pageIndicator.text = getString(R.string.page_of, position + 1, pageCount)
    }

    // ---------------------------------------------------------------------------------------------
    // WebView: DOCX, XLSX, PPTX, DOC, RTF, TXT, ODT
    // ---------------------------------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private fun openWebDocument(document: DocumentEntry, viewerType: String) {
        binding.pdfPager.isVisible = false
        binding.pageIndicator.isVisible = false
        binding.errorState.isVisible = false
        binding.webContainer.isVisible = true
        binding.viewerProgress.isVisible = true

        val web = WebView(this)
        webView = web
        web.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        web.setBackgroundColor(ContextCompat.getColor(this, R.color.viewer_background))

        with(web.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }

        web.addJavascriptInterface(DocBridge(), "AndroidDoc")
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                if (url.host != ASSET_HOST) return null
                return serveLocalRequest(url)
            }

            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                // Внутри просмотрщика нет внешних переходов: ссылки в документах не уводят из приложения.
                return request?.url?.host != ASSET_HOST
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (request?.isForMainFrame == true) {
                    showError(
                        title = getString(R.string.viewer_loader_error_title),
                        message = getString(R.string.viewer_error_message),
                        showExternal = true
                    )
                }
            }
        }

        binding.webContainer.addView(web)
        currentViewerType = viewerType
        web.loadUrl(buildViewerUrl(document, viewerType))

        // Страховка на случай, если JS-движок завис или не сообщил о результате.
        scheduleTimeout()
    }

    /** Адрес локальной страницы просмотрщика (отдаётся через shouldInterceptRequest, без сети). */
    private fun buildViewerUrl(document: DocumentEntry, viewerType: String): String {
        val editable = if (DocumentTypes.isEditable(document.extension)) "1" else "0"
        return "https://$ASSET_HOST/assets/viewer/viewer.html" +
            "?type=${Uri.encode(viewerType)}" +
            "&file=${Uri.encode(document.storedName)}" +
            "&ext=${Uri.encode(document.extension)}" +
            "&editable=$editable"
    }

    // ---------------------------------------------------------------------------------------------
    // Редактирование (этап 12): команда «Изменить» в WebView и сохранение через мост
    // ---------------------------------------------------------------------------------------------

    /** Передаёт просмотрщику команду войти в режим правки и показывает подсказку по коду ответа. */
    private fun startEditing() {
        val document = entry ?: return
        val web = webView
        if (web == null || !DocumentTypes.isEditable(document.extension)) {
            Toast.makeText(this, R.string.edit_unavailable, Toast.LENGTH_SHORT).show()
            return
        }
        if (!contentReady) {
            Toast.makeText(this, R.string.edit_not_ready, Toast.LENGTH_SHORT).show()
            return
        }
        web.evaluateJavascript(
            "(function(){try{return (window.CheckDocEditor&&window.CheckDocEditor.start)" +
                "?window.CheckDocEditor.start():'not-ready';}catch(e){return 'error';}})()"
        ) { raw ->
            if (destroyed) return@evaluateJavascript
            when (raw?.trim()?.trim('"').orEmpty()) {
                "ok", "busy" -> Unit
                "protected" -> Toast.makeText(this, R.string.edit_protected, Toast.LENGTH_LONG).show()
                "toolarge" -> Toast.makeText(this, R.string.edit_too_large, Toast.LENGTH_LONG).show()
                "unsupported" -> Toast.makeText(this, R.string.edit_unavailable, Toast.LENGTH_SHORT).show()
                else -> Toast.makeText(this, R.string.edit_not_ready, Toast.LENGTH_SHORT).show()
            }
        }
    }

    /** Документ сохранён после правки: обновляем шапку, показываем подтверждение и перечитываем файл. */
    private fun onDocumentSaved(updated: DocumentEntry) {
        entry = updated
        updateToolbarSubtitle(updated)
        Toast.makeText(this, R.string.edit_saved, Toast.LENGTH_SHORT).show()
        val web = webView ?: return
        val viewerType = currentViewerType ?: return
        // Просмотрщик перезагружается с новым содержимым файла (edit-режим в JS сбрасывается).
        contentReady = false
        binding.errorState.isVisible = false
        binding.webContainer.isVisible = true
        binding.viewerProgress.isVisible = true
        cancelTimeout()
        scheduleTimeout()
        web.loadUrl(buildViewerUrl(updated, viewerType))
    }

    /** Сообщает JS-редактору об ошибке сохранения (при успехе просмотрщик просто перезагружается). */
    private fun notifySaveResult(ok: Boolean, message: String) {
        val web = webView ?: return
        val js = "window.CheckDocEditor&&window.CheckDocEditor.onSaveResult&&" +
            "window.CheckDocEditor.onSaveResult(${if (ok) "true" else "false"},${JSONObject.quote(message)})"
        web.evaluateJavascript(js, null)
    }

    /** Запускает (или перезапускает) сторожевой таймер загрузки WebView-просмотрщика. */
    private fun scheduleTimeout() {
        cancelTimeout()
        val timeout = Runnable {
            if (!destroyed && !contentReady) {
                showError(
                    title = getString(R.string.viewer_error_title),
                    message = getString(R.string.viewer_timeout_message),
                    showExternal = true
                )
            }
        }
        timeoutRunnable = timeout
        mainHandler.postDelayed(timeout, LOAD_TIMEOUT_MS)
    }

    /** Отдаёт локальные файлы (assets/viewer и копии документов) без доступа к file://. */
    private fun serveLocalRequest(url: Uri): WebResourceResponse {
        val path = url.path.orEmpty()
        return try {
            when {
                path.startsWith("/assets/viewer/") -> {
                    val relative = path.removePrefix("/assets/viewer/")
                    if (relative.contains("..")) return notFound()
                    val stream = assets.open("viewer/$relative")
                    val mime = mimeForAsset(relative)
                    val encoding = if (mime.startsWith("text/") || mime == "application/javascript") "utf-8" else null
                    WebResourceResponse(mime, encoding, stream)
                }
                path.startsWith("/doc/") -> {
                    val storedName = path.removePrefix("/doc/")
                    val document = entry
                    if (document == null || storedName != document.storedName) return notFound()
                    val file = repository.documentFile(document)
                    if (!file.isFile) return notFound()
                    WebResourceResponse("application/octet-stream", null, FileInputStream(file))
                }
                else -> notFound()
            }
        } catch (_: IOException) {
            notFound()
        }
    }

    private fun mimeForAsset(relativePath: String): String = when {
        relativePath.endsWith(".html") -> "text/html"
        relativePath.endsWith(".js") -> "application/javascript"
        relativePath.endsWith(".css") -> "text/css"
        relativePath.endsWith(".svg") -> "image/svg+xml"
        relativePath.endsWith(".json") -> "application/json"
        else -> "application/octet-stream"
    }

    private fun notFound(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "utf-8",
        404,
        "Not Found",
        mapOf("Cache-Control" to "no-store"),
        ByteArrayInputStream(ByteArray(0))
    )

    private fun onWebDocumentReady() {
        if (destroyed) return
        contentReady = true
        cancelTimeout()
        binding.viewerProgress.isVisible = false
        binding.webContainer.isVisible = true
        binding.errorState.isVisible = false
    }

    private inner class DocBridge {
        @JavascriptInterface
        fun ready() {
            runOnUiThread { onWebDocumentReady() }
        }

        /** Просмотрщик ждёт действий пользователя (например, ввод пароля PDF): таймер не нужен. */
        @JavascriptInterface
        fun waitForInput() {
            runOnUiThread { cancelTimeout() }
        }

        /** Просмотрщик снова работает (пользователь отправил пароль): перезапускаем таймер. */
        @JavascriptInterface
        fun working() {
            runOnUiThread {
                if (!destroyed && !contentReady) scheduleTimeout()
            }
        }

        @JavascriptInterface
        fun error(message: String?) {
            val safeMessage = message?.trim()?.take(400).orEmpty()
            runOnUiThread {
                if (!destroyed) {
                    showError(
                        title = getString(R.string.viewer_error_title),
                        message = safeMessage.ifEmpty { getString(R.string.viewer_error_message) },
                        showExternal = true
                    )
                }
            }
        }

        /**
         * Сохраняет отредактированный документ (base64 из JS) в приватную копию приложения.
         * Вызывается из фонового потока WebView; результат обрабатывается в UI-потоке.
         */
        @JavascriptInterface
        fun saveDocument(base64Data: String?, extension: String?) {
            val document = entry
            if (document == null || !DocumentTypes.isEditable(document.extension)) {
                runOnUiThread { if (!destroyed) notifySaveResult(false, getString(R.string.edit_unavailable)) }
                return
            }
            if (base64Data.isNullOrEmpty() || base64Data.length > MAX_SAVE_BASE64_CHARS) {
                runOnUiThread { if (!destroyed) notifySaveResult(false, getString(R.string.edit_save_failed)) }
                return
            }
            val result = runCatching {
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                repository.replaceContent(document.id, bytes)
            }
            runOnUiThread {
                if (destroyed) return@runOnUiThread
                result.onSuccess { updated -> onDocumentSaved(updated) }
                    .onFailure { error ->
                        val reason = error.message?.take(160).orEmpty()
                        val message = if (reason.isNotEmpty()) {
                            getString(R.string.edit_save_failed) + ": " + reason
                        } else {
                            getString(R.string.edit_save_failed)
                        }
                        notifySaveResult(false, message)
                    }
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Общее
    // ---------------------------------------------------------------------------------------------

    private fun showError(title: String, message: String, showExternal: Boolean) {
        cancelTimeout()
        binding.viewerProgress.isVisible = false
        binding.webContainer.isVisible = false
        binding.pdfPager.isVisible = false
        binding.pageIndicator.isVisible = false
        binding.errorState.isVisible = true
        binding.errorTitle.text = title
        binding.errorMessage.text = message
        binding.openExternalButton.isVisible = showExternal
    }

    private fun openExternally() {
        val document = entry ?: return
        val file = repository.documentFile(document)
        val opened = file.isFile && FileOpener.openExternally(this, document, file)
        if (!opened) {
            Toast.makeText(this, R.string.no_app_to_open, Toast.LENGTH_SHORT).show()
        }
    }

    private fun cancelTimeout() {
        timeoutRunnable?.let { mainHandler.removeCallbacks(it) }
        timeoutRunnable = null
    }

    override fun onDestroy() {
        destroyed = true
        cancelTimeout()
        pdfRenderer?.close()
        pdfRenderer = null
        binding.pdfPager.adapter = null
        destroyWebView()
        super.onDestroy()
    }

    private fun destroyWebView() {
        val web = webView ?: return
        webView = null
        try {
            web.stopLoading()
            web.removeJavascriptInterface("AndroidDoc")
            web.webViewClient = WebViewClient()
            binding.webContainer.removeView(web)
            web.removeAllViews()
            web.destroy()
        } catch (_: Exception) {
        }
    }

    companion object {
        private const val EXTRA_DOCUMENT_ID = "extra_document_id"
        private const val ASSET_HOST = "appassets.androidplatform.net"
        private const val LOAD_TIMEOUT_MS = 45_000L

        // Ограничение на размер base64, принимаемого из JS-редактора (150 МБ файла ≈ 200 МБ base64).
        private const val MAX_SAVE_BASE64_CHARS = 210_000_000

        fun start(context: Context, documentId: String) {
            val intent = Intent(context, ViewerActivity::class.java)
                .putExtra(EXTRA_DOCUMENT_ID, documentId)
            context.startActivity(intent)
        }
    }
}

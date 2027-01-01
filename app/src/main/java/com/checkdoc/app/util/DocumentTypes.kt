package com.checkdoc.app.util

import java.io.File
import java.util.Locale
import java.util.zip.ZipFile

/** Тип движка, которым открывается документ. */
enum class ViewerType(val jsType: String?) {
    PDF(null),
    DOCX("docx"),
    SHEET("sheet"),
    PPTX("pptx"),
    DOC_TEXT("doc"),
    CSV("csv"),
    TXT("txt"),
    RTF("rtf"),
    ODT("odt"),
    ODP("odp"),
    UNSUPPORTED(null)
}

/** Категория документа: отвечает за цвет/надпись бейджа и способ просмотра. */
enum class DocumentKind(
    val badge: String,
    val colorHex: String,
    val viewerType: ViewerType
) {
    PDF("PDF", "#E5484D", ViewerType.PDF),
    DOCX("DOC", "#2563EB", ViewerType.DOCX),
    XLSX("XLS", "#159A63", ViewerType.SHEET),
    PPTX("PPT", "#E8662A", ViewerType.PPTX),
    DOC("DOC", "#2563EB", ViewerType.DOC_TEXT),
    XLS("XLS", "#159A63", ViewerType.SHEET),
    PPT("PPT", "#E8662A", ViewerType.PPTX),
    ODS("ODS", "#159A63", ViewerType.SHEET),
    CSV("CSV", "#0E8F9C", ViewerType.CSV),
    TXT("TXT", "#64748B", ViewerType.TXT),
    RTF("RTF", "#7C5CE0", ViewerType.RTF),
    ODT("ODT", "#2563EB", ViewerType.ODT),
    ODP("ODP", "#E8662A", ViewerType.ODP)
}

/**
 * Определение формата по расширению, MIME-типу и (при необходимости) по содержимому файла.
 * Не зависит от Android API, чтобы логику можно было проверять JVM-тестами.
 */
object DocumentTypes {

    private val EXTENSION_TO_KIND: Map<String, DocumentKind> = mapOf(
        "pdf" to DocumentKind.PDF,
        "docx" to DocumentKind.DOCX,
        "docm" to DocumentKind.DOCX,
        "xlsx" to DocumentKind.XLSX,
        "xlsm" to DocumentKind.XLSX,
        "xlsb" to DocumentKind.XLSX,
        "pptx" to DocumentKind.PPTX,
        "pptm" to DocumentKind.PPTX,
        "doc" to DocumentKind.DOC,
        "xls" to DocumentKind.XLS,
        "ppt" to DocumentKind.PPT,
        "ods" to DocumentKind.ODS,
        "csv" to DocumentKind.CSV,
        "txt" to DocumentKind.TXT,
        "text" to DocumentKind.TXT,
        "rtf" to DocumentKind.RTF,
        "odt" to DocumentKind.ODT,
        "odp" to DocumentKind.ODP
    )

    private val EXTENSION_TO_MIME: Map<String, String> = mapOf(
        "pdf" to "application/pdf",
        "docx" to "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "docm" to "application/vnd.ms-word.document.macroEnabled.12",
        "xlsx" to "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xlsm" to "application/vnd.ms-excel.sheet.macroEnabled.12",
        "xlsb" to "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
        "pptx" to "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "pptm" to "application/vnd.ms-powerpoint.presentation.macroEnabled.12",
        "doc" to "application/msword",
        "xls" to "application/vnd.ms-excel",
        "ppt" to "application/vnd.ms-powerpoint",
        "ods" to "application/vnd.oasis.opendocument.spreadsheet",
        "odt" to "application/vnd.oasis.opendocument.text",
        "odp" to "application/vnd.oasis.opendocument.presentation",
        "csv" to "text/csv",
        "txt" to "text/plain",
        "text" to "text/plain",
        "rtf" to "application/rtf"
    )

    private val MIME_TO_EXTENSION: Map<String, String> = mapOf(
        "application/pdf" to "pdf",
        "application/x-pdf" to "pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" to "docx",
        "application/vnd.ms-word.document.macroenabled.12" to "docm",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" to "xlsx",
        "application/vnd.ms-excel.sheet.macroenabled.12" to "xlsm",
        "application/vnd.ms-excel.sheet.binary.macroenabled.12" to "xlsb",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation" to "pptx",
        "application/vnd.ms-powerpoint.presentation.macroenabled.12" to "pptm",
        "application/msword" to "doc",
        "application/vnd.ms-excel" to "xls",
        "application/vnd.ms-powerpoint" to "ppt",
        "application/vnd.oasis.opendocument.spreadsheet" to "ods",
        "application/vnd.oasis.opendocument.text" to "odt",
        "application/vnd.oasis.opendocument.presentation" to "odp",
        "text/csv" to "csv",
        "text/comma-separated-values" to "csv",
        "application/csv" to "csv",
        "text/plain" to "txt",
        "application/rtf" to "rtf",
        "text/rtf" to "rtf"
    )

    /** Человекочитаемый список форматов для диалога «О форматах». */
    const val SUPPORTED_FORMATS_LINE =
        "PDF · DOCX · DOCM · XLSX · XLSM · XLSB · XLS · ODS · CSV · PPTX · PPTM · PPT · ODP · DOC · TXT · RTF · ODT"

    fun normalizeExtension(raw: String?): String =
        raw.orEmpty().trim().removePrefix(".").lowercase(Locale.ROOT)

    fun kindFor(extension: String?): DocumentKind? = EXTENSION_TO_KIND[normalizeExtension(extension)]

    fun isSupported(extension: String?): Boolean = kindFor(extension) != null

    /** Форматы, в которых приложение умеет вносить простые поправки (текст, абзацы, ячейки). */
    private val EDITABLE_EXTENSIONS: Set<String> = setOf(
        "txt", "text", "csv", "docx", "odt", "xlsx", "xls", "ods"
    )

    fun isEditable(extension: String?): Boolean = normalizeExtension(extension) in EDITABLE_EXTENSIONS

    fun mimeForExtension(extension: String?): String =
        EXTENSION_TO_MIME[normalizeExtension(extension)] ?: "application/octet-stream"

    fun extensionFromMime(mime: String?): String? {
        val normalized = mime.orEmpty().substringBefore(';').trim().lowercase(Locale.ROOT)
        return MIME_TO_EXTENSION[normalized]
    }

    /** Расширение из отображаемого имени файла (без точки, в нижнем регистре). */
    fun extensionFromName(name: String?): String? {
        if (name.isNullOrBlank()) return null
        val dot = name.lastIndexOf('.')
        if (dot <= 0 || dot == name.lastIndex) return null
        val ext = normalizeExtension(name.substring(dot + 1))
        return ext.takeIf { it.length in 1..6 && it.all { c -> c.isLetterOrDigit() } }
    }

    /**
     * Пытается определить формат по «магическим» байтам:
     * PDF, OOXML (docx/xlsx/pptx), OpenDocument (odt/ods/odp).
     */
    fun sniffExtension(file: File): String? {
        return try {
            val header = ByteArray(8)
            val read = file.inputStream().use { it.read(header) }
            if (read < 4) return null

            if (header[0] == '%'.code.toByte() && header[1] == 'P'.code.toByte() &&
                header[2] == 'D'.code.toByte() && header[3] == 'F'.code.toByte()
            ) {
                return "pdf"
            }

            if (header[0] == 'P'.code.toByte() && header[1] == 'K'.code.toByte()) {
                ZipFile(file).use { zip ->
                    val names = zip.entries().asSequence().map { it.name }.toSet()
                    when {
                        "word/document.xml" in names -> return "docx"
                        "xl/workbook.xml" in names || "xl/workbook.bin" in names -> return "xlsx"
                        "ppt/presentation.xml" in names -> return "pptx"
                    }
                    val mimeEntry = zip.getEntry("mimetype")
                    if (mimeEntry != null) {
                        val mime = zip.getInputStream(mimeEntry).bufferedReader(Charsets.UTF_8)
                            .use { it.readText() }.trim().lowercase(Locale.ROOT)
                        when {
                            mime == "application/vnd.oasis.opendocument.text" -> return "odt"
                            mime == "application/vnd.oasis.opendocument.spreadsheet" -> return "ods"
                            mime == "application/vnd.oasis.opendocument.presentation" -> return "odp"
                        }
                    }
                }
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Итоговое определение расширения для импортируемого файла.
     * Порядок: поддерживаемое расширение имени → поддерживаемый MIME → сигнатура содержимого.
     * Возвращает null, если формат не поддерживается.
     */
    fun resolveExtension(displayName: String?, mime: String?, file: File): String? {
        val fromName = extensionFromName(displayName)
        if (fromName != null && isSupported(fromName)) return fromName

        val fromMime = extensionFromMime(mime)
        if (fromMime != null && isSupported(fromMime)) return fromMime

        val sniffed = sniffExtension(file)
        if (sniffed != null && isSupported(sniffed)) return sniffed

        return null
    }

    /** Расширение для сообщения об ошибке, когда формат не поддержан. */
    fun describeUnsupportedExtension(displayName: String?, mime: String?, file: File): String {
        val fromName = extensionFromName(displayName)
        if (!fromName.isNullOrBlank()) return fromName.uppercase(Locale.ROOT)
        val fromMime = extensionFromMime(mime)
        if (!fromMime.isNullOrBlank()) return fromMime.uppercase(Locale.ROOT)
        val sniffed = sniffExtension(file)
        if (!sniffed.isNullOrBlank()) return sniffed.uppercase(Locale.ROOT)
        return "?"
    }
}

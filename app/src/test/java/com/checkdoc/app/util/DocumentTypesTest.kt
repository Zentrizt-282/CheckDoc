package com.checkdoc.app.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class DocumentTypesTest {

    @get:Rule
    val temp = TemporaryFolder()

    private fun zipWith(name: String, entries: Map<String, String>): File {
        val file = temp.newFile(name)
        ZipOutputStream(file.outputStream()).use { out ->
            entries.forEach { (entryName, content) ->
                out.putNextEntry(ZipEntry(entryName))
                out.write(content.toByteArray(Charsets.UTF_8))
                out.closeEntry()
            }
        }
        return file
    }

    @Test
    fun normalizeExtension_stripsDotSpacesAndCase() {
        assertEquals("pdf", DocumentTypes.normalizeExtension(" .PDF "))
        assertEquals("docx", DocumentTypes.normalizeExtension(".Docx"))
        assertEquals("", DocumentTypes.normalizeExtension(null))
        assertEquals("", DocumentTypes.normalizeExtension("  "))
    }

    @Test
    fun kindFor_mapsAllSupportedExtensions() {
        val expected = mapOf(
            "pdf" to DocumentKind.PDF,
            "docx" to DocumentKind.DOCX,
            "docm" to DocumentKind.DOCX,
            "xlsx" to DocumentKind.XLSX,
            "xlsm" to DocumentKind.XLSX,
            "xlsb" to DocumentKind.XLSX,
            "xls" to DocumentKind.XLS,
            "ods" to DocumentKind.ODS,
            "csv" to DocumentKind.CSV,
            "pptx" to DocumentKind.PPTX,
            "pptm" to DocumentKind.PPTX,
            "ppt" to DocumentKind.PPT,
            "doc" to DocumentKind.DOC,
            "txt" to DocumentKind.TXT,
            "text" to DocumentKind.TXT,
            "rtf" to DocumentKind.RTF,
            "odt" to DocumentKind.ODT,
            "odp" to DocumentKind.ODP
        )
        expected.forEach { (ext, kind) ->
            assertEquals("Расширение $ext", kind, DocumentTypes.kindFor(ext))
            assertEquals("Расширение в верхнем регистре $ext", kind, DocumentTypes.kindFor(ext.uppercase()))
            assertTrue(DocumentTypes.isSupported(ext))
        }
        assertNull(DocumentTypes.kindFor("exe"))
        assertNull(DocumentTypes.kindFor(""))
        assertNull(DocumentTypes.kindFor(null))
        assertFalse(DocumentTypes.isSupported("zip"))
    }

    @Test
    fun viewerTypes_matchKinds() {
        assertEquals(ViewerType.PDF, DocumentKind.PDF.viewerType)
        assertEquals(ViewerType.DOCX, DocumentKind.DOCX.viewerType)
        assertEquals(ViewerType.SHEET, DocumentKind.XLSX.viewerType)
        assertEquals(ViewerType.SHEET, DocumentKind.XLS.viewerType)
        assertEquals(ViewerType.SHEET, DocumentKind.ODS.viewerType)
        assertEquals(ViewerType.PPTX, DocumentKind.PPTX.viewerType)
        assertEquals(ViewerType.PPTX, DocumentKind.PPT.viewerType)
        assertEquals(ViewerType.DOC_TEXT, DocumentKind.DOC.viewerType)
        assertEquals(ViewerType.CSV, DocumentKind.CSV.viewerType)
        assertEquals(ViewerType.TXT, DocumentKind.TXT.viewerType)
        assertEquals(ViewerType.RTF, DocumentKind.RTF.viewerType)
        assertEquals(ViewerType.ODT, DocumentKind.ODT.viewerType)
        assertEquals(ViewerType.ODP, DocumentKind.ODP.viewerType)

        assertEquals("docx", ViewerType.DOCX.jsType)
        assertEquals("sheet", ViewerType.SHEET.jsType)
        assertEquals("pptx", ViewerType.PPTX.jsType)
        assertEquals("doc", ViewerType.DOC_TEXT.jsType)
        assertEquals("csv", ViewerType.CSV.jsType)
        assertEquals("txt", ViewerType.TXT.jsType)
        assertEquals("rtf", ViewerType.RTF.jsType)
        assertEquals("odt", ViewerType.ODT.jsType)
        assertEquals("odp", ViewerType.ODP.jsType)
        assertNull(ViewerType.PDF.jsType)
        assertNull(ViewerType.UNSUPPORTED.jsType)
    }

    @Test
    fun isEditable_allowsOnlySimpleEditableFormats() {
        listOf("txt", "text", "csv", "docx", "odt", "xlsx", "xls", "ods", "TXT", " .Docx ").forEach { ext ->
            assertTrue("Ожидался редактируемый формат $ext", DocumentTypes.isEditable(ext))
        }
        listOf("pdf", "doc", "docm", "rtf", "pptx", "ppt", "pptm", "odp", "xlsm", "xlsb", "zip", "", null).forEach { ext ->
            assertFalse("Формат $ext не должен быть редактируемым", DocumentTypes.isEditable(ext))
        }
    }

    @Test
    fun mimeForExtension_returnsKnownMimeOrOctetStream() {
        assertEquals("application/pdf", DocumentTypes.mimeForExtension("pdf"))
        assertEquals("application/pdf", DocumentTypes.mimeForExtension(".PDF"))
        assertEquals(
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            DocumentTypes.mimeForExtension("docx")
        )
        assertEquals("application/vnd.ms-excel", DocumentTypes.mimeForExtension("xls"))
        assertEquals("text/csv", DocumentTypes.mimeForExtension("csv"))
        assertEquals("application/octet-stream", DocumentTypes.mimeForExtension("unknown"))
    }

    @Test
    fun extensionFromMime_handlesParametersCaseAndUnknown() {
        assertEquals("pdf", DocumentTypes.extensionFromMime("application/pdf"))
        assertEquals("txt", DocumentTypes.extensionFromMime("text/plain; charset=utf-8"))
        assertEquals("docx", DocumentTypes.extensionFromMime("  Application/Vnd.OpenXMLformats-Officedocument.WordprocessingML.Document "))
        assertEquals("odt", DocumentTypes.extensionFromMime("application/vnd.oasis.opendocument.text"))
        assertNull(DocumentTypes.extensionFromMime("application/zip"))
        assertNull(DocumentTypes.extensionFromMime(null))
    }

    @Test
    fun extensionFromName_handlesEdgeCases() {
        assertEquals("pdf", DocumentTypes.extensionFromName("Отчёт 2026.PDF"))
        assertEquals("docx", DocumentTypes.extensionFromName("file.tar.docx"))
        assertEquals("gz", DocumentTypes.extensionFromName("archive.tar.gz"))
        assertNull(DocumentTypes.extensionFromName(null))
        assertNull(DocumentTypes.extensionFromName(""))
        assertNull(DocumentTypes.extensionFromName("noextension"))
        assertNull(DocumentTypes.extensionFromName(".hidden"))
        assertNull(DocumentTypes.extensionFromName("trailingdot."))
        assertNull(DocumentTypes.extensionFromName("too.longextension"))
        assertNull(DocumentTypes.extensionFromName("bad.ext!"))
        assertNull(DocumentTypes.extensionFromName("bad.e-xt"))
    }

    @Test
    fun sniffExtension_detectsPdfBySignature() {
        val pdf = temp.newFile("file.bin").apply { writeBytes("%PDF-1.7\n%всё остальное".toByteArray()) }
        assertEquals("pdf", DocumentTypes.sniffExtension(pdf))
    }

    @Test
    fun sniffExtension_detectsOoxmlAndOpenDocument() {
        val docx = zipWith("a.zip", mapOf("word/document.xml" to "<w:document/>"))
        val xlsx = zipWith("b.zip", mapOf("xl/workbook.xml" to "<workbook/>"))
        val pptx = zipWith("c.zip", mapOf("ppt/presentation.xml" to "<p:presentation/>"))
        val odt = zipWith("d.zip", mapOf("mimetype" to "application/vnd.oasis.opendocument.text"))
        val ods = zipWith("e.zip", mapOf("mimetype" to "application/vnd.oasis.opendocument.spreadsheet"))
        val odp = zipWith("f.zip", mapOf("mimetype" to "application/vnd.oasis.opendocument.presentation"))

        assertEquals("docx", DocumentTypes.sniffExtension(docx))
        assertEquals("xlsx", DocumentTypes.sniffExtension(xlsx))
        assertEquals("pptx", DocumentTypes.sniffExtension(pptx))
        assertEquals("odt", DocumentTypes.sniffExtension(odt))
        assertEquals("ods", DocumentTypes.sniffExtension(ods))
        assertEquals("odp", DocumentTypes.sniffExtension(odp))
    }

    @Test
    fun sniffExtension_returnsNullForUnknownAndBrokenFiles() {
        val text = temp.newFile("plain.txt").apply { writeText("обычный текст") }
        val brokenZip = temp.newFile("broken.zip").apply { writeBytes(byteArrayOf(0x50, 0x4B, 0x03, 0x04, 1, 2, 3)) }
        val empty = temp.newFile("empty.bin")

        assertNull(DocumentTypes.sniffExtension(text))
        assertNull(DocumentTypes.sniffExtension(brokenZip))
        assertNull(DocumentTypes.sniffExtension(empty))
        assertNull(DocumentTypes.sniffExtension(File(temp.root, "missing.pdf")))
    }

    @Test
    fun resolveExtension_prefersNameThenMimeThenContent() {
        val pdf = temp.newFile("unknown.dat").apply { writeBytes("%PDF-1.4".toByteArray()) }
        val text = temp.newFile("another.dat").apply { writeText("hello") }

        // 1. Поддерживаемое расширение имени имеет приоритет.
        assertEquals("docx", DocumentTypes.resolveExtension("Договор.DOCX", "application/pdf", pdf))
        // 2. Неизвестное расширение — берём поддерживаемый MIME.
        assertEquals("txt", DocumentTypes.resolveExtension("note.xyz", "text/plain; charset=utf-8", text))
        // 3. Нет подсказок в имени и MIME — смотрим на содержимое.
        assertEquals("pdf", DocumentTypes.resolveExtension("unknown.dat", "application/octet-stream", pdf))
        assertEquals("pdf", DocumentTypes.resolveExtension(null, null, pdf))
        // 4. Ничего не подошло — null.
        assertNull(DocumentTypes.resolveExtension("photo.jpg", "image/jpeg", text))
        assertNull(DocumentTypes.resolveExtension(null, null, text))
    }

    @Test
    fun describeUnsupportedExtension_returnsBestGuess() {
        val pdf = temp.newFile("x.dat").apply { writeBytes("%PDF-1.4".toByteArray()) }
        val text = temp.newFile("y.dat").apply { writeText("hello") }

        assertEquals("PAGES", DocumentTypes.describeUnsupportedExtension("slides.pages", null, text))
        assertEquals("JPG", DocumentTypes.describeUnsupportedExtension("photo.JPG", null, text))
        assertEquals("DOC", DocumentTypes.describeUnsupportedExtension("scan", "application/msword", text))
        // Если в имени есть расширение, показываем именно его (его и видит пользователь).
        assertEquals("DAT", DocumentTypes.describeUnsupportedExtension("blob.dat", "application/octet-stream", pdf))
        // Если расширения нет и MIME неизвестен — определяем по сигнатуре содержимого.
        assertEquals("PDF", DocumentTypes.describeUnsupportedExtension("blob", "application/octet-stream", pdf))
        assertEquals("?", DocumentTypes.describeUnsupportedExtension(null, null, text))
    }
}

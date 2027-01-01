package com.checkdoc.app.data

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import com.checkdoc.app.model.DocumentEntry
import com.checkdoc.app.util.DocumentTypes
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.Locale
import java.util.UUID

class ImportException(message: String) : Exception(message)

/**
 * Хранилище документов: копии файлов в filesDir/documents и JSON-индекс.
 * Все операции с индексом синхронизированы; импорт выполняется на Dispatchers.IO.
 */
class DocumentRepository(context: Context) {

    private val appContext = context.applicationContext
    private val docsDir = File(appContext.filesDir, DOCUMENTS_DIR).apply { mkdirs() }
    private val indexFile = File(appContext.filesDir, INDEX_FILE_NAME)
    private val lock = Any()
    private var cache: MutableList<DocumentEntry>? = null

    fun list(): List<DocumentEntry> = synchronized(lock) {
        loadLocked().sortedByDescending { it.lastOpenedAt }.toList()
    }

    fun get(id: String): DocumentEntry? = synchronized(lock) {
        loadLocked().firstOrNull { it.id == id }
    }

    fun documentFile(entry: DocumentEntry): File = File(docsDir, entry.storedName)

    /** Безопасно возвращает файл по имени копии (без выхода за пределы docsDir). */
    fun documentFile(storedName: String): File? {
        if (storedName.isBlank() || storedName.contains('/') || storedName.contains('\\') || storedName.contains("..")) {
            return null
        }
        val file = File(docsDir, storedName)
        return file.takeIf { it.isFile }
    }

    fun touch(id: String) = synchronized(lock) {
        val items = loadLocked()
        val index = items.indexOfFirst { it.id == id }
        if (index >= 0) {
            items[index] = items[index].copy(lastOpenedAt = System.currentTimeMillis())
            saveLocked()
        }
    }

    fun delete(id: String): Boolean = synchronized(lock) {
        val items = loadLocked()
        val index = items.indexOfFirst { it.id == id }
        if (index < 0) {
            false
        } else {
            val removed = items.removeAt(index)
            File(docsDir, removed.storedName).delete()
            saveLocked()
            true
        }
    }

    /**
     * Заменяет содержимое копии документа после редактирования (этап 12).
     * Запись атомарная: сначала во временный файл, затем переименование поверх старого;
     * при ошибке прежняя версия документа остаётся нетронутой. Размер в индексе обновляется.
     */
    fun replaceContent(id: String, bytes: ByteArray): DocumentEntry = synchronized(lock) {
        if (bytes.isEmpty()) throw IOException("Пустой файл")
        if (bytes.size > MAX_FILE_SIZE) throw IOException("Файл слишком большой")
        val items = loadLocked()
        val index = items.indexOfFirst { it.id == id }
        if (index < 0) throw IOException("Документ не найден")
        val current = items[index]
        val target = File(docsDir, current.storedName)
        val temp = File(docsDir, "edit_${UUID.randomUUID()}.tmp")
        try {
            FileOutputStream(temp).use { out ->
                out.write(bytes)
                out.flush()
                try {
                    out.fd.sync()
                } catch (_: Exception) {
                    // sync может быть недоступен на некоторых ФС — данные уже записаны.
                }
            }
            if (!temp.renameTo(target)) {
                temp.copyTo(target, overwrite = true)
                temp.delete()
            }
        } catch (e: IOException) {
            temp.delete()
            throw e
        } catch (e: Exception) {
            temp.delete()
            throw IOException(e.message ?: "ошибка записи")
        }
        val updated = current.copy(
            size = bytes.size.toLong(),
            mimeType = DocumentTypes.mimeForExtension(current.extension)
        )
        items[index] = updated
        saveLocked()
        updated
    }

    suspend fun import(uri: Uri): Result<DocumentEntry> = withContext(Dispatchers.IO) {
        runCatching { importBlocking(uri) }
    }

    private fun importBlocking(uri: Uri): DocumentEntry {
        val resolver = appContext.contentResolver
        var displayName: String? = null
        var sizeHint = -1L

        try {
            resolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIndex >= 0 && !cursor.isNull(nameIndex)) {
                        displayName = cursor.getString(nameIndex)
                    }
                    val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) {
                        sizeHint = cursor.getLong(sizeIndex)
                    }
                }
            }
        } catch (_: Exception) {
            // Некоторые провайдеры не поддерживают query — имя возьмём из URI.
        }

        if (sizeHint > MAX_FILE_SIZE) {
            throw ImportException("Файл слишком большой: максимум ${MAX_FILE_SIZE / (1024 * 1024)} МБ")
        }

        val mime = try {
            resolver.getType(uri)
        } catch (_: Exception) {
            null
        }

        val cleanedName = sanitizeDisplayName(displayName, uri)
        val tempFile = File(docsDir, "import_${UUID.randomUUID()}.tmp")
        var copied = 0L
        try {
            val input = resolver.openInputStream(uri)
                ?: throw ImportException("Не удалось открыть выбранный файл")
            input.use { source ->
                FileOutputStream(tempFile).use { target ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val read = source.read(buffer)
                        if (read < 0) break
                        copied += read
                        if (copied > MAX_FILE_SIZE) {
                            throw ImportException("Файл слишком большой: максимум ${MAX_FILE_SIZE / (1024 * 1024)} МБ")
                        }
                        target.write(buffer, 0, read)
                    }
                    target.flush()
                }
            }

            if (copied == 0L) {
                throw ImportException("Файл пуст")
            }

            val extension = DocumentTypes.resolveExtension(cleanedName, mime, tempFile)
                ?: run {
                    val label = DocumentTypes.describeUnsupportedExtension(cleanedName, mime, tempFile)
                    throw ImportException("Формат $label не поддерживается")
                }

            val storedName = "${UUID.randomUUID()}.$extension"
            val destination = File(docsDir, storedName)
            if (!tempFile.renameTo(destination)) {
                tempFile.copyTo(destination, overwrite = true)
                tempFile.delete()
            }

            val now = System.currentTimeMillis()
            val entry = DocumentEntry(
                id = UUID.randomUUID().toString(),
                name = cleanedName,
                storedName = storedName,
                extension = extension,
                mimeType = DocumentTypes.mimeForExtension(extension),
                size = copied,
                addedAt = now,
                lastOpenedAt = now
            )

            synchronized(lock) {
                loadLocked().add(entry)
                saveLocked()
            }
            return entry
        } catch (e: ImportException) {
            tempFile.delete()
            throw e
        } catch (e: SecurityException) {
            tempFile.delete()
            throw ImportException("Нет доступа к выбранному файлу")
        } catch (e: Exception) {
            tempFile.delete()
            throw ImportException("Не удалось открыть файл: ${e.message ?: "неизвестная ошибка"}")
        }
    }

    private fun sanitizeDisplayName(rawName: String?, uri: Uri): String {
        var name = rawName?.trim().orEmpty()
        if (name.isBlank()) {
            name = try {
                uri.lastPathSegment.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            } catch (_: Exception) {
                ""
            }
        }
        if (name.isBlank()) name = "Документ"
        if (name.length > 180) {
            val ext = DocumentTypes.extensionFromName(name)
            name = if (ext != null && ext.length < 10) {
                name.take(160) + "." + ext
            } else {
                name.take(180)
            }
        }
        return name
    }

    private fun loadLocked(): MutableList<DocumentEntry> {
        cache?.let { return it }
        val items = mutableListOf<DocumentEntry>()
        if (indexFile.isFile) {
            try {
                val array = JSONArray(indexFile.readText(Charsets.UTF_8))
                for (i in 0 until array.length()) {
                    val obj = array.optJSONObject(i) ?: continue
                    val entry = DocumentEntry.fromJson(obj) ?: continue
                    if (File(docsDir, entry.storedName).isFile) {
                        items.add(entry)
                    }
                }
            } catch (_: Exception) {
                // Повреждённый индекс не должен ронять приложение: начнём с пустого списка.
                items.clear()
            }
        }
        cache = items
        return items
    }

    private fun saveLocked() {
        val items = cache ?: return
        val array = JSONArray()
        items.forEach { array.put(it.toJson()) }
        val temp = File(appContext.filesDir, "$INDEX_FILE_NAME.tmp")
        try {
            temp.writeText(array.toString(), Charsets.UTF_8)
            if (indexFile.exists()) indexFile.delete()
            if (!temp.renameTo(indexFile)) {
                temp.copyTo(indexFile, overwrite = true)
                temp.delete()
            }
        } catch (_: Exception) {
            // Индекс — вспомогательные данные; ошибка записи не должна ронять приложение.
        }
    }

    companion object {
        private const val DOCUMENTS_DIR = "documents"
        private const val INDEX_FILE_NAME = "documents_index.json"
        const val MAX_FILE_SIZE: Long = 150L * 1024 * 1024

        fun formatMegabytes(): String = String.format(Locale.ROOT, "%d", MAX_FILE_SIZE / (1024 * 1024))
    }
}

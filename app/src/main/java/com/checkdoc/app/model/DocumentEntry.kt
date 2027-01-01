package com.checkdoc.app.model

import org.json.JSONObject

/**
 * Запись о документе, импортированном в приватное хранилище приложения.
 * [storedName] — имя копии внутри filesDir/documents, [extension] — расширение в нижнем регистре.
 */
data class DocumentEntry(
    val id: String,
    val name: String,
    val storedName: String,
    val extension: String,
    val mimeType: String,
    val size: Long,
    val addedAt: Long,
    val lastOpenedAt: Long
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("storedName", storedName)
        put("extension", extension)
        put("mimeType", mimeType)
        put("size", size)
        put("addedAt", addedAt)
        put("lastOpenedAt", lastOpenedAt)
    }

    companion object {
        fun fromJson(json: JSONObject): DocumentEntry? = try {
            val id = json.getString("id")
            val storedName = json.getString("storedName")
            if (id.isBlank() || storedName.isBlank()) {
                null
            } else {
                DocumentEntry(
                    id = id,
                    name = json.optString("name", "Документ").ifBlank { "Документ" },
                    storedName = storedName,
                    extension = json.optString("extension", "").lowercase(),
                    mimeType = json.optString("mimeType", "application/octet-stream"),
                    size = json.optLong("size", 0L),
                    addedAt = json.optLong("addedAt", 0L),
                    lastOpenedAt = json.optLong("lastOpenedAt", json.optLong("addedAt", 0L))
                )
            }
        } catch (_: Exception) {
            null
        }
    }
}

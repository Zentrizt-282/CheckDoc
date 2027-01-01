package com.checkdoc.app.util

import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.roundToLong

/** Форматирование размеров, дат и числительных для русского интерфейса. */
object Formatters {

    private val RU: Locale = Locale.forLanguageTag("ru-RU")

    fun formatSize(bytes: Long, locale: Locale = RU): String {
        if (bytes < 0) return "0 Б"
        if (bytes < 1024) return "$bytes Б"
        val kb = bytes / 1024.0
        if (kb < 1024) return "${formatNumber(kb, if (kb < 10) 1 else 0, locale)} КБ"
        val mb = kb / 1024.0
        if (mb < 1024) return "${formatNumber(mb, 1, locale)} МБ"
        val gb = mb / 1024.0
        return "${formatNumber(gb, 1, locale)} ГБ"
    }

    private fun formatNumber(value: Double, decimals: Int, locale: Locale): String {
        if (decimals == 0) return value.roundToLong().toString()
        return String.format(locale, "%.${decimals}f", value)
    }

    /**
     * Дата в стиле списка документов:
     * «сегодня, 14:05», «вчера, 09:12», «29 дек., 14:05» (текущий год), «29 дек. 2025» (другой год).
     */
    fun formatDate(timestamp: Long, now: Long = System.currentTimeMillis(), locale: Locale = RU): String {
        if (timestamp <= 0L) return ""
        val then = Calendar.getInstance(locale).apply { timeInMillis = timestamp }
        val current = Calendar.getInstance(locale).apply { timeInMillis = now }

        val sameYear = then.get(Calendar.YEAR) == current.get(Calendar.YEAR)
        val dayDiff = if (sameYear) {
            then.get(Calendar.DAY_OF_YEAR) - current.get(Calendar.DAY_OF_YEAR)
        } else {
            val startThen = Calendar.getInstance(locale).apply {
                timeInMillis = timestamp
                set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            }
            val startNow = Calendar.getInstance(locale).apply {
                timeInMillis = now
                set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            }
            ((startThen.timeInMillis - startNow.timeInMillis) / 86_400_000L).toInt()
        }

        return when {
            dayDiff == 0 -> "сегодня, " + SimpleDateFormat("HH:mm", locale).format(Date(timestamp))
            dayDiff == -1 -> "вчера, " + SimpleDateFormat("HH:mm", locale).format(Date(timestamp))
            sameYear -> SimpleDateFormat("d MMM, HH:mm", locale).format(Date(timestamp))
            else -> SimpleDateFormat("d MMM yyyy", locale).format(Date(timestamp)).replace("..", ".")
        }
    }

    fun plural(count: Int, one: String, few: String, many: String): String {
        val n = kotlin.math.abs(count) % 100
        if (n in 11..14) return many
        return when (n % 10) {
            1 -> one
            2, 3, 4 -> few
            else -> many
        }
    }

    fun pagesLabel(count: Int): String = "$count ${plural(count, "страница", "страницы", "страниц")}"
}

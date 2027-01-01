package com.checkdoc.app.util

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.Calendar
import java.util.Locale

class FormattersTest {

    private val ru: Locale = Locale.forLanguageTag("ru-RU")

    private fun stamp(year: Int, month: Int, day: Int, hour: Int, minute: Int): Long =
        Calendar.getInstance(ru).apply {
            set(year, month - 1, day, hour, minute, 0)
            set(Calendar.MILLISECOND, 0)
        }.timeInMillis

    @Test
    fun formatSize_usesRussianUnitsAndComma() {
        assertEquals("0 Б", Formatters.formatSize(0, ru))
        assertEquals("0 Б", Formatters.formatSize(-10, ru))
        assertEquals("512 Б", Formatters.formatSize(512, ru))
        assertEquals("1023 Б", Formatters.formatSize(1023, ru))
        assertEquals("1,0 КБ", Formatters.formatSize(1024, ru))
        assertEquals("1,5 КБ", Formatters.formatSize(1536, ru))
        assertEquals("9,9 КБ", Formatters.formatSize(10_137, ru))
        assertEquals("10 КБ", Formatters.formatSize(10_240, ru))
        assertEquals("1,0 МБ", Formatters.formatSize(1024L * 1024, ru))
        assertEquals("2,5 МБ", Formatters.formatSize((2.5 * 1024 * 1024).toLong(), ru))
        assertEquals("1,0 ГБ", Formatters.formatSize(1024L * 1024 * 1024, ru))
        assertEquals("3,2 ГБ", Formatters.formatSize((3.2 * 1024 * 1024 * 1024).toLong(), ru))
    }

    @Test
    fun formatSize_respectsLocale() {
        assertEquals("1.5 КБ", Formatters.formatSize(1536, Locale.US))
    }

    @Test
    fun formatDate_todayAndYesterday() {
        val now = stamp(2026, 12, 29, 15, 0)
        assertEquals("сегодня, 14:05", Formatters.formatDate(stamp(2026, 12, 29, 14, 5), now, ru))
        assertEquals("сегодня, 00:00", Formatters.formatDate(stamp(2026, 12, 29, 0, 0), now, ru))
        assertEquals("вчера, 23:59", Formatters.formatDate(stamp(2026, 12, 28, 23, 59), now, ru))
        assertEquals("вчера, 09:12", Formatters.formatDate(stamp(2026, 12, 28, 9, 12), now, ru))
    }

    @Test
    fun formatDate_yesterdayAcrossNewYear() {
        val now = stamp(2026, 1, 1, 0, 30)
        assertEquals("вчера, 23:30", Formatters.formatDate(stamp(2025, 12, 31, 23, 30), now, ru))
        assertEquals("сегодня, 00:10", Formatters.formatDate(stamp(2026, 1, 1, 0, 10), now, ru))
    }

    @Test
    fun formatDate_sameYearShowsDayAndMonth() {
        val now = stamp(2026, 12, 29, 15, 0)
        assertEquals("25 дек., 14:05", Formatters.formatDate(stamp(2026, 12, 25, 14, 5), now, ru))
        assertEquals("9 дек., 08:00", Formatters.formatDate(stamp(2026, 12, 9, 8, 0), now, ru))
    }

    @Test
    fun formatDate_otherYearShowsYear() {
        val now = stamp(2026, 12, 29, 15, 0)
        assertEquals("25 дек. 2025", Formatters.formatDate(stamp(2025, 12, 25, 14, 5), now, ru))
        assertEquals("1 янв. 2024", Formatters.formatDate(stamp(2024, 1, 1, 10, 0), now, ru))
    }

    @Test
    fun formatDate_zeroOrNegativeIsEmpty() {
        assertEquals("", Formatters.formatDate(0L, stamp(2026, 12, 29, 15, 0), ru))
        assertEquals("", Formatters.formatDate(-1L, stamp(2026, 12, 29, 15, 0), ru))
    }

    @Test
    fun plural_handlesRussianRules() {
        assertEquals("страница", Formatters.plural(1, "страница", "страницы", "страниц"))
        assertEquals("страницы", Formatters.plural(2, "страница", "страницы", "страниц"))
        assertEquals("страницы", Formatters.plural(3, "страница", "страницы", "страниц"))
        assertEquals("страницы", Formatters.plural(4, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(5, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(11, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(12, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(14, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(20, "страница", "страницы", "страниц"))
        assertEquals("страница", Formatters.plural(21, "страница", "страницы", "страниц"))
        assertEquals("страницы", Formatters.plural(22, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(25, "страница", "страницы", "страниц"))
        assertEquals("страница", Formatters.plural(101, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(111, "страница", "страницы", "страниц"))
        assertEquals("страниц", Formatters.plural(0, "страница", "страницы", "страниц"))
    }

    @Test
    fun pagesLabel_buildsReadableLabel() {
        assertEquals("1 страница", Formatters.pagesLabel(1))
        assertEquals("2 страницы", Formatters.pagesLabel(2))
        assertEquals("5 страниц", Formatters.pagesLabel(5))
        assertEquals("14 страниц", Formatters.pagesLabel(14))
        assertEquals("21 страница", Formatters.pagesLabel(21))
    }
}

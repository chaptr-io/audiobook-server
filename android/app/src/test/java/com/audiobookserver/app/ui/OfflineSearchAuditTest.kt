package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineSearchAuditTest {
    @Test
    fun `normalizeOfflineFilterText folds diacritics and smart apostrophes`() {
        assertEquals("jose garcia", normalizeOfflineFilterText("  José García  "))
        assertEquals("ender's game", normalizeOfflineFilterText("Ender\u2019s Game"))
        assertEquals("", normalizeOfflineFilterText(null))
    }

    @Test
    fun `multi-token offline filtering matches across title and author`() {
        val haystack = normalizeOfflineFilterText("The Way of Kings Brandon Sanderson Stormlight Archive")
        val tokens = normalizeOfflineFilterText("sanderson kings")
            .split(Regex("\\s+"))
            .filter { it.isNotEmpty() }
        assertTrue(tokens.all { haystack.contains(it) })
    }
}

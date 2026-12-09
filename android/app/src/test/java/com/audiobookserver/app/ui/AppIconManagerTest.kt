package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class AppIconManagerTest {
    @Test
    fun `defines 48 unique icon aliases`() {
        assertEquals(48, AppIconManager.ICON_ALIAS_MAP.size)
        assertEquals(48, AppIconManager.ICON_ALIAS_MAP.values.toSet().size)
    }

    @Test
    fun `normalizes valid and invalid icon ids`() {
        assertEquals("midnight", AppIconManager.normalizeIconId("midnight"))
        assertEquals("book", AppIconManager.normalizeIconId("  BOOK "))
        assertEquals("default", AppIconManager.normalizeIconId("unknown"))
        assertEquals("default", AppIconManager.normalizeIconId(null))
    }

    @Test
    fun `maps icon ids to manifest activity alias class names`() {
        assertEquals(
            "com.audiobookserver.app.ui.MainActivityAliasDefault",
            AppIconManager.aliasClassNameFor("default"),
        )
        assertEquals(
            "com.audiobookserver.app.ui.MainActivityAliasEmerald",
            AppIconManager.aliasClassNameFor("emerald"),
        )
        assertEquals(
            "com.audiobookserver.app.ui.MainActivityAliasDefault",
            AppIconManager.aliasClassNameFor("invalid"),
        )
    }
}

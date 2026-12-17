package com.audiobookserver.app.ui

import org.junit.Assert.assertTrue
import org.junit.Test

class WebInputScrollHelperTest {
    @Test
    fun `script guards fixed and sticky ancestors and already-visible inputs`() {
        val js = buildScrollFocusedWebInputJs()
        assertTrue(js.contains("st.position==='fixed'||st.position==='sticky'"))
        assertTrue(js.contains("if(rect.top>=topBound&&rect.bottom<=bottomBound)return;"))
        assertTrue(js.contains("if(fixedOrStickyAncestor){"))
        assertTrue(js.contains("innerScroller.scrollBy("))
        assertTrue(js.contains("el.scrollIntoView({block:'center',behavior:'smooth'});"))
    }
}

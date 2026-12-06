package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WebFileChooserTest {

    @Test
    fun `multiple image accept types produce image wildcard primary type and extra mime types`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf("image/jpeg", "image/png", "image/webp"),
            allowMultiple = false,
            title = null,
        )

        assertEquals("image/*", spec.primaryType)
        assertEquals(listOf("image/jpeg", "image/png", "image/webp"), spec.extraMimeTypes)
        assertFalse(spec.allowMultiple)
        assertEquals("Choose image", spec.chooserTitle)
    }

    @Test
    fun `comma separated accept string splits and deduplicates mime types`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf(" image/jpeg , image/png,image/webp, image/png "),
            allowMultiple = false,
            title = null,
        )

        assertEquals("image/*", spec.primaryType)
        assertEquals(listOf("image/jpeg", "image/png", "image/webp"), spec.extraMimeTypes)
        assertEquals("Choose image", spec.chooserTitle)
    }

    @Test
    fun `single mime type uses exact primary type with no extras`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf("image/png"),
            allowMultiple = false,
            title = null,
        )

        assertEquals("image/png", spec.primaryType)
        assertTrue(spec.extraMimeTypes.isEmpty())
        assertEquals("Choose image", spec.chooserTitle)
    }

    @Test
    fun `mixed top-level categories fall back to wildcard primary type`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf("image/png", "application/pdf"),
            allowMultiple = true,
            title = null,
        )

        assertEquals("*/*", spec.primaryType)
        assertEquals(listOf("image/png", "application/pdf"), spec.extraMimeTypes)
        assertTrue(spec.allowMultiple)
        assertEquals("Choose file", spec.chooserTitle)
    }

    @Test
    fun `file extensions are mapped to mime types`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf(".jpg", ".webp"),
            allowMultiple = false,
            title = null,
        )

        assertEquals("image/*", spec.primaryType)
        assertEquals(listOf("image/jpeg", "image/webp"), spec.extraMimeTypes)
        assertEquals("Choose image", spec.chooserTitle)
    }

    @Test
    fun `empty null or wildcard accept types fall back to unrestricted wildcard`() {
        val emptySpec = buildFileChooserSpec(emptyArray(), false, null)
        assertEquals("*/*", emptySpec.primaryType)
        assertTrue(emptySpec.extraMimeTypes.isEmpty())
        assertEquals("Choose file", emptySpec.chooserTitle)

        val nullSpec = buildFileChooserSpec(null, false, null)
        assertEquals("*/*", nullSpec.primaryType)
        assertTrue(nullSpec.extraMimeTypes.isEmpty())

        val wildcardSpec = buildFileChooserSpec(arrayOf("image/jpeg", "*/*"), false, null)
        assertEquals("*/*", wildcardSpec.primaryType)
        assertTrue(wildcardSpec.extraMimeTypes.isEmpty())
    }

    @Test
    fun `custom title and allowMultiple flag are preserved`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf("image/jpeg", "image/png"),
            allowMultiple = true,
            title = "Select Cover Art",
        )

        assertEquals("Select Cover Art", spec.chooserTitle)
        assertTrue(spec.allowMultiple)
    }

    @Test
    fun `audiobook m4b accept types use wildcard mime so Android picker does not grey out m4b files`() {
        val spec = buildFileChooserSpec(
            acceptTypes = arrayOf(".m4b,.mp3,.m4a,.jpg,.png,.cue"),
            allowMultiple = true,
            title = null,
        )

        assertEquals("*/*", spec.primaryType)
        assertTrue(spec.extraMimeTypes.isEmpty())
        assertTrue(spec.allowMultiple)
        assertEquals("Choose audiobook files", spec.chooserTitle)
    }

    @Test
    fun `collectSelectedItems handles cancellation, single, multi, and empty ok results`() {
        assertNull(
            collectSelectedItems(
                resultCode = 0,
                okCode = -1,
                singleItem = "content://media/1",
                clipItems = listOf("content://media/2"),
            )
        )

        assertEquals(
            listOf("content://media/1"),
            collectSelectedItems(
                resultCode = -1,
                okCode = -1,
                singleItem = "content://media/1",
                clipItems = emptyList(),
            ),
        )

        assertEquals(
            listOf("content://media/2", "content://media/3"),
            collectSelectedItems(
                resultCode = -1,
                okCode = -1,
                singleItem = "content://media/1",
                clipItems = listOf("content://media/2", null, "content://media/3", "content://media/2"),
            ),
        )

        assertNull(
            collectSelectedItems<String>(
                resultCode = -1,
                okCode = -1,
                singleItem = null,
                clipItems = listOf(null),
            )
        )
    }
}

package com.audiobookserver.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.abs

class AmbientPlayerBackdropTest {

    @Test
    fun computeAmbientOrbs_returnsThreeOrbsThatMoveSignificantlyAcrossPhases() {
        val width = 1080f
        val height = 2400f

        val start = computeAmbientOrbs(phase = 0f, width = width, height = height, isLightTheme = false)
        val quarter = computeAmbientOrbs(
            phase = (PI / 2.0).toFloat(),
            width = width,
            height = height,
            isLightTheme = false,
        )

        assertEquals(3, start.size)
        assertEquals(3, quarter.size)

        // Primary orb should travel noticeably across the upper canvas
        val primaryDx = abs(quarter[0].centerX - start[0].centerX)
        val primaryDy = abs(quarter[0].centerY - start[0].centerY)
        assertTrue("Expected primary orb horizontal travel > 150px, got $primaryDx", primaryDx > 150f)
        assertTrue("Expected primary orb vertical travel > 100px, got $primaryDy", primaryDy > 100f)

        // All orbs should change radius and alpha as phase advances
        start.indices.forEach { i ->
            assertTrue(
                "Expected orb $i radius to breathe",
                abs(quarter[i].radius - start[i].radius) > 1f,
            )
            assertTrue(
                "Expected orb $i coreAlpha to pulse",
                abs(quarter[i].coreAlpha - start[i].coreAlpha) > 0.005f,
            )
        }
    }

    @Test
    fun computeAmbientOrbs_scalesAlphaSofterInLightThemeAndStaysWithinBounds() {
        val phases = listOf(0f, 1.2f, 2.7f, 4.1f, 5.8f)

        phases.forEach { phase ->
            val dark = computeAmbientOrbs(phase = phase, width = 1080f, height = 2400f, isLightTheme = false)
            val light = computeAmbientOrbs(phase = phase, width = 1080f, height = 2400f, isLightTheme = true)

            dark.indices.forEach { i ->
                assertTrue(dark[i].coreAlpha in 0f..1f)
                assertTrue(dark[i].midAlpha in 0f..1f)
                assertTrue(light[i].coreAlpha in 0f..1f)
                assertTrue(light[i].midAlpha in 0f..1f)
                assertTrue(
                    "Light theme coreAlpha (${light[i].coreAlpha}) should be softer than dark (${dark[i].coreAlpha})",
                    light[i].coreAlpha < dark[i].coreAlpha,
                )
            }
        }
    }
}

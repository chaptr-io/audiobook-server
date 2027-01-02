package com.audiobookserver.app

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Test

class LocaleFilterConsistencyTest {
    @Test
    fun `all localized values strings directories are declared in localeFilters`() {
        val candidates = listOf(
            File("."),
            File("app"),
            File("android/app"),
            File("/app/android/app"),
        )
        val appDir = requireNotNull(
            candidates.firstOrNull { File(it, "build.gradle.kts").isFile && File(it, "src/main/res").isDirectory }
        ) {
            "android/app directory not found in ${candidates.map { it.absolutePath }}"
        }

        val gradleText = File(appDir, "build.gradle.kts").readText()
        val blockMatch = requireNotNull(
            Regex("""localeFilters\s*\+=\s*listOf\((.*?)\)""", setOf(RegexOption.DOT_MATCHES_ALL))
                .find(gradleText)
        ) {
            "localeFilters += listOf(...) block not found in ${File(appDir, "build.gradle.kts").absolutePath}"
        }

        val localeFilters = Regex(""""([^"]+)"""")
            .findAll(blockMatch.groupValues[1])
            .map { it.groupValues[1] }
            .toSet()

        assertTrue("Expected localeFilters to be non-empty", localeFilters.isNotEmpty())
        assertTrue("Expected localeFilters to contain 'en'", "en" in localeFilters)
        assertTrue("Expected localeFilters to contain 'he'", "he" in localeFilters)
        assertTrue("Expected localeFilters to contain 'iw'", "iw" in localeFilters)

        val resDir = File(appDir, "src/main/res")
        val localizedQualifiers = resDir
            .listFiles()
            .orEmpty()
            .filter { it.isDirectory && it.name.startsWith("values-") && File(it, "strings.xml").isFile }
            .map { it.name.removePrefix("values-") }
            .sorted()

        assertTrue("Expected localized values-*/strings.xml directories to be non-empty", localizedQualifiers.isNotEmpty())
        assertTrue("Expected localized values-*/strings.xml directories to include 'iw'", "iw" in localizedQualifiers)

        val missing = localizedQualifiers.filterNot { it in localeFilters }
        assertTrue(
            "Missing localeFilters entries for localized strings.xml directories: $missing (declared: ${localeFilters.sorted()})",
            missing.isEmpty(),
        )
    }
}

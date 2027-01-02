package com.audiobookserver.app

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element

class LocaleFilterConsistencyTest {
    private fun findAppDir(): File {
        val candidates = listOf(
            File("."),
            File("app"),
            File("android/app"),
            File("/app/android/app"),
        )
        return requireNotNull(
            candidates.firstOrNull { File(it, "build.gradle.kts").isFile && File(it, "src/main/res").isDirectory }
        ) {
            "android/app directory not found in ${candidates.map { it.absolutePath }}"
        }
    }

    private fun extractPlaceholders(value: String): List<String> = Regex("""%(?:\d+\$)?[sd]""")
        .findAll(value)
        .map { it.value }
        .sorted()
        .toList()

    private fun parseResources(xmlFile: File): Pair<Map<String, String>, Map<String, Map<String, String>>> {
        val doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(xmlFile)
        val strings = linkedMapOf<String, String>()
        val plurals = linkedMapOf<String, Map<String, String>>()
        val children = doc.documentElement.childNodes
        for (i in 0 until children.length) {
            val node = children.item(i) as? Element
            if (node != null && node.getAttribute("translatable") != "false") {
                val name = node.getAttribute("name")
                when (node.tagName) {
                    "string" -> strings[name] = node.textContent
                    "plurals" -> plurals[name] = parsePluralItems(node)
                }
            }
        }
        return strings to plurals
    }

    private fun parsePluralItems(node: Element): Map<String, String> {
        val items = linkedMapOf<String, String>()
        val itemNodes = node.getElementsByTagName("item")
        for (j in 0 until itemNodes.length) {
            val item = itemNodes.item(j) as? Element
            if (item != null) {
                items[item.getAttribute("quantity")] = item.textContent
            }
        }
        return items
    }

    private fun validateStringEntries(
        localeName: String,
        baseStrings: Map<String, String>,
        localizedStrings: Map<String, String>,
    ): List<String> {
        val errors = mutableListOf<String>()
        for ((key, baseValue) in baseStrings) {
            val localized = localizedStrings[key]
            when {
                localized == null -> errors += "$localeName: missing string '$key'"

                localized.isBlank() -> errors += "$localeName: empty string '$key'"

                extractPlaceholders(baseValue) != extractPlaceholders(localized) ->
                    errors += "$localeName: placeholder mismatch in '$key': expected ${extractPlaceholders(baseValue)}, got ${extractPlaceholders(localized)}"
            }
        }
        for (extra in localizedStrings.keys - baseStrings.keys) {
            errors += "$localeName: extra string '$extra'"
        }
        return errors
    }

    private fun validatePluralEntries(
        localeName: String,
        basePlurals: Map<String, Map<String, String>>,
        localizedPlurals: Map<String, Map<String, String>>,
    ): List<String> {
        val errors = mutableListOf<String>()
        for ((key, baseItems) in basePlurals) {
            val localizedItems = localizedPlurals[key]
            val expectedVars = extractPlaceholders(baseItems["other"].orEmpty())
            if (localizedItems == null) {
                errors += "$localeName: missing plurals '$key'"
            } else if ("other" !in localizedItems) {
                errors += "$localeName: plurals '$key' missing quantity 'other'"
            } else {
                errors += validatePluralItems(localeName, key, expectedVars, localizedItems)
            }
        }
        for (extra in localizedPlurals.keys - basePlurals.keys) {
            errors += "$localeName: extra plurals '$extra'"
        }
        return errors
    }

    private fun validatePluralItems(
        localeName: String,
        key: String,
        expectedVars: List<String>,
        localizedItems: Map<String, String>,
    ): List<String> = localizedItems.mapNotNull { (quantity, value) ->
        when {
            value.isBlank() -> "$localeName: empty plurals '$key[$quantity]'"

            extractPlaceholders(value) != expectedVars ->
                "$localeName: placeholder mismatch in '$key[$quantity]': expected $expectedVars, got ${extractPlaceholders(value)}"

            else -> null
        }
    }

    @Test
    fun `all localized values strings directories are declared in localeFilters`() {
        val appDir = findAppDir()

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

    @Test
    fun `all localized values strings xml files match base keys and placeholders`() {
        val resDir = File(findAppDir(), "src/main/res")
        val (baseStrings, basePlurals) = parseResources(File(resDir, "values/strings.xml"))
        val errors = mutableListOf<String>()

        val localizedDirs = resDir
            .listFiles()
            .orEmpty()
            .filter { it.isDirectory && it.name.startsWith("values-") && File(it, "strings.xml").isFile }
            .sortedBy { it.name }

        for (dir in localizedDirs) {
            val (strings, plurals) = parseResources(File(dir, "strings.xml"))
            errors += validateStringEntries(dir.name, baseStrings, strings)
            errors += validatePluralEntries(dir.name, basePlurals, plurals)
        }

        assertTrue("Localized strings.xml parity errors:\n${errors.joinToString("\n")}", errors.isEmpty())
    }
}

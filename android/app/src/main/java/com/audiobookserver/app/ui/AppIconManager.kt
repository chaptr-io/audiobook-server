package com.audiobookserver.app.ui

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager

/**
 * Manages switching the Android launcher icon at runtime using `<activity-alias>` entries
 * declared in AndroidManifest.xml.
 */
object AppIconManager {
    const val DEFAULT_ICON_ID = "default"

    internal val ICON_ALIAS_MAP: Map<String, String> = linkedMapOf(
        "default" to "com.audiobookserver.app.ui.MainActivityAliasDefault",
        "midnight" to "com.audiobookserver.app.ui.MainActivityAliasMidnight",
        "emerald" to "com.audiobookserver.app.ui.MainActivityAliasEmerald",
        "crimson" to "com.audiobookserver.app.ui.MainActivityAliasCrimson",
        "violet" to "com.audiobookserver.app.ui.MainActivityAliasViolet",
        "paper" to "com.audiobookserver.app.ui.MainActivityAliasPaper",
        "book" to "com.audiobookserver.app.ui.MainActivityAliasBook",
        "book-midnight" to "com.audiobookserver.app.ui.MainActivityAliasBookMidnight",
        "book-emerald" to "com.audiobookserver.app.ui.MainActivityAliasBookEmerald",
        "book-crimson" to "com.audiobookserver.app.ui.MainActivityAliasBookCrimson",
        "book-violet" to "com.audiobookserver.app.ui.MainActivityAliasBookViolet",
        "book-paper" to "com.audiobookserver.app.ui.MainActivityAliasBookPaper",
        "wave-amber" to "com.audiobookserver.app.ui.MainActivityAliasWaveAmber",
        "wave-midnight" to "com.audiobookserver.app.ui.MainActivityAliasWaveMidnight",
        "wave-emerald" to "com.audiobookserver.app.ui.MainActivityAliasWaveEmerald",
        "wave-crimson" to "com.audiobookserver.app.ui.MainActivityAliasWaveCrimson",
        "wave-violet" to "com.audiobookserver.app.ui.MainActivityAliasWaveViolet",
        "wave-paper" to "com.audiobookserver.app.ui.MainActivityAliasWavePaper",
        "bookmark-amber" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkAmber",
        "bookmark-midnight" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkMidnight",
        "bookmark-emerald" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkEmerald",
        "bookmark-crimson" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkCrimson",
        "bookmark-violet" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkViolet",
        "bookmark-paper" to "com.audiobookserver.app.ui.MainActivityAliasBookmarkPaper",
        "vinyl-amber" to "com.audiobookserver.app.ui.MainActivityAliasVinylAmber",
        "vinyl-midnight" to "com.audiobookserver.app.ui.MainActivityAliasVinylMidnight",
        "vinyl-emerald" to "com.audiobookserver.app.ui.MainActivityAliasVinylEmerald",
        "vinyl-crimson" to "com.audiobookserver.app.ui.MainActivityAliasVinylCrimson",
        "vinyl-violet" to "com.audiobookserver.app.ui.MainActivityAliasVinylViolet",
        "vinyl-paper" to "com.audiobookserver.app.ui.MainActivityAliasVinylPaper",
        "play-amber" to "com.audiobookserver.app.ui.MainActivityAliasPlayAmber",
        "play-midnight" to "com.audiobookserver.app.ui.MainActivityAliasPlayMidnight",
        "play-emerald" to "com.audiobookserver.app.ui.MainActivityAliasPlayEmerald",
        "play-crimson" to "com.audiobookserver.app.ui.MainActivityAliasPlayCrimson",
        "play-violet" to "com.audiobookserver.app.ui.MainActivityAliasPlayViolet",
        "play-paper" to "com.audiobookserver.app.ui.MainActivityAliasPlayPaper",
        "mic-amber" to "com.audiobookserver.app.ui.MainActivityAliasMicAmber",
        "mic-midnight" to "com.audiobookserver.app.ui.MainActivityAliasMicMidnight",
        "mic-emerald" to "com.audiobookserver.app.ui.MainActivityAliasMicEmerald",
        "mic-crimson" to "com.audiobookserver.app.ui.MainActivityAliasMicCrimson",
        "mic-violet" to "com.audiobookserver.app.ui.MainActivityAliasMicViolet",
        "mic-paper" to "com.audiobookserver.app.ui.MainActivityAliasMicPaper",
        "cassette-amber" to "com.audiobookserver.app.ui.MainActivityAliasCassetteAmber",
        "cassette-midnight" to "com.audiobookserver.app.ui.MainActivityAliasCassetteMidnight",
        "cassette-emerald" to "com.audiobookserver.app.ui.MainActivityAliasCassetteEmerald",
        "cassette-crimson" to "com.audiobookserver.app.ui.MainActivityAliasCassetteCrimson",
        "cassette-violet" to "com.audiobookserver.app.ui.MainActivityAliasCassetteViolet",
        "cassette-paper" to "com.audiobookserver.app.ui.MainActivityAliasCassettePaper",
    )

    fun normalizeIconId(raw: String?): String {
        val candidate = raw?.trim()?.lowercase()
        return if (candidate != null && ICON_ALIAS_MAP.containsKey(candidate)) {
            candidate
        } else {
            DEFAULT_ICON_ID
        }
    }

    fun aliasClassNameFor(iconId: String?): String =
        ICON_ALIAS_MAP.getValue(normalizeIconId(iconId))

    /**
     * Enables the `<activity-alias>` corresponding to [iconId] and disables all other aliases.
     * Returns true if any component state was changed.
     */
    fun applyLauncherIcon(context: Context, iconId: String?): Boolean {
        val targetId = normalizeIconId(iconId)
        val targetClassName = ICON_ALIAS_MAP.getValue(targetId)
        val pm = context.packageManager
        val pkgName = context.packageName

        var changed = false
        // Enable target first so the launcher always sees at least one active entry.
        val targetComponent = ComponentName(pkgName, targetClassName)
        if (pm.getComponentEnabledSetting(targetComponent) != PackageManager.COMPONENT_ENABLED_STATE_ENABLED) {
            pm.setComponentEnabledSetting(
                targetComponent,
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
                PackageManager.DONT_KILL_APP,
            )
            changed = true
        }

        for ((id, className) in ICON_ALIAS_MAP) {
            if (id == targetId) continue
            val component = ComponentName(pkgName, className)
            if (pm.getComponentEnabledSetting(component) != PackageManager.COMPONENT_ENABLED_STATE_DISABLED) {
                pm.setComponentEnabledSetting(
                    component,
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                    PackageManager.DONT_KILL_APP,
                )
                changed = true
            }
        }
        return changed
    }
}

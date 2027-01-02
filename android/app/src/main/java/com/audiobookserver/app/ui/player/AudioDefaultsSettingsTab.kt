@file:androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)

package com.audiobookserver.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.data.PlayerPreferencesDto
import com.audiobookserver.app.media.SpeechAudioProcessor

@Composable
internal fun AudioDefaultsSettingsTab(
    prefs: PlayerPreferencesDto,
    onUpdate: ((PlayerPreferencesDto) -> PlayerPreferencesDto) -> Unit,
    modifier: Modifier = Modifier,
) {
    val theme = LocalVisualTheme.current
    val activeBands = remember(prefs.eqPreset, prefs.eqBands) {
        SpeechAudioProcessor.resolveEqPresetBands(prefs.eqPreset, prefs.eqBands)
    }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Default audio settings apply to all books unless overridden per book in the Sound menu.",
            style = MaterialTheme.typography.bodySmall,
            color = theme.muted,
        )

        SettingsToggleRow(
            title = "Auto-normalize loudness",
            subtitle = "Levels audiobooks to -16 LUFS using analyzed loudness",
            checked = prefs.autoNormalizeEnabled,
            onCheckedChange = { enabled -> onUpdate { it.copy(autoNormalizeEnabled = enabled) } },
        )

        SettingsToggleRow(
            title = "Spoken-word dynamic range compression",
            subtitle = "Raises quiet whispers and tames loud peaks",
            checked = prefs.drcEnabled,
            onCheckedChange = { enabled -> onUpdate { it.copy(drcEnabled = enabled) } },
        )

        HorizontalDivider(color = theme.border)

        Text(
            text = "Default volume boost: ${if (prefs.defaultVolumeBoostDb > 0) "+${prefs.defaultVolumeBoostDb} dB" else "Off"}",
            style = MaterialTheme.typography.labelLarge,
            color = theme.text,
            fontWeight = FontWeight.SemiBold,
        )
        VolumeBoostChipRow(
            selectedDb = prefs.defaultVolumeBoostDb,
            onSelectDb = { db -> onUpdate { it.copy(defaultVolumeBoostDb = db) } },
        )

        HorizontalDivider(color = theme.border)

        Text(
            text = "Default vocal EQ",
            style = MaterialTheme.typography.labelLarge,
            color = theme.text,
            fontWeight = FontWeight.SemiBold,
        )
        VocalEqControlsSection(
            selectedPreset = prefs.eqPreset,
            activeBands = activeBands,
            onSelectPreset = { id, bands -> onUpdate { it.copy(eqPreset = id, eqBands = bands) } },
            onBandsChanged = { bands -> onUpdate { it.copy(eqPreset = "custom", eqBands = bands) } },
            labelWidthDp = 50,
            valueWidthDp = 40,
        )
    }
}

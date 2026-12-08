package com.audiobookserver.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.PlayerPreferencesDto

@Composable
internal fun OfflinePlayerSettingsDialog(
    initialPreferences: PlayerPreferencesDto,
    onApply: (PlayerPreferencesDto) -> Unit,
    onPlayTonePreview: (event: String, preset: String, loudnessPercent: Int, duckPercent: Int) -> Unit,
    onOpenWebSettings: (() -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    var prefs by remember { mutableStateOf(initialPreferences) }
    var activeTab by remember { mutableStateOf("playback") }

    fun update(transform: (PlayerPreferencesDto) -> PlayerPreferencesDto) {
        val next = transform(prefs)
        prefs = next
        onApply(next)
    }

    Surface(
        color = theme.bg,
        modifier = Modifier.fillMaxSize(),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            // Header
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Player Settings",
                        color = theme.text,
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = "Synced to your account across devices.",
                        color = theme.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_x),
                        contentDescription = "Close settings",
                        tint = theme.textSecondary,
                        modifier = Modifier.size(22.dp),
                    )
                }
            }

            HorizontalDivider(color = theme.border)

            // Tab selector: Playback | Sleep Timer
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(theme.surface)
                    .padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                listOf("playback" to "Playback", "sleep_timer" to "Sleep Timer").forEach { (tabId, label) ->
                    val selected = activeTab == tabId
                    FilterChip(
                        selected = selected,
                        onClick = { activeTab = tabId },
                        label = {
                            Text(
                                text = label,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        },
                        colors = FilterChipDefaults.filterChipColors(
                            selectedContainerColor = theme.accent,
                            selectedLabelColor = theme.onAccent,
                            labelColor = theme.textSecondary,
                        ),
                        border = FilterChipDefaults.filterChipBorder(
                            enabled = true,
                            selected = selected,
                            borderColor = theme.border,
                            selectedBorderColor = theme.accent,
                        ),
                    )
                }
            }

            HorizontalDivider(color = theme.border)

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (activeTab == "playback") {
                    PlaybackSettingsTab(
                        prefs = prefs,
                        onUpdate = ::update,
                        onPlayTonePreview = onPlayTonePreview,
                        modifier = Modifier.weight(1f),
                    )
                } else {
                    SleepTimerSettingsTab(
                        prefs = prefs,
                        onUpdate = ::update,
                        onPlayTonePreview = onPlayTonePreview,
                        modifier = Modifier.weight(1f),
                    )
                }

                if (onOpenWebSettings != null) {
                    HorizontalDivider(color = theme.border)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        TextButton(onClick = onOpenWebSettings) {
                            Text(
                                text = "All Settings…",
                                color = theme.accent,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }
                }
            }
        }
    }
}

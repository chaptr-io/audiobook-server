package com.audiobookserver.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderColors
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import com.audiobookserver.app.R

/**
 * Controlled wrapper around Material3's SliderState-based Slider API that keeps
 * the slider state synchronized when [value] changes externally (e.g. preset selection),
 * and includes a right-side lock toggle that defaults to locked on every mount.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlayerSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    valueRange: ClosedFloatingPointRange<Float>,
    modifier: Modifier = Modifier,
    colors: SliderColors = SliderDefaults.colors(),
    onValueChangeFinished: (() -> Unit)? = null,
) {
    val theme = LocalVisualTheme.current
    var locked by remember { mutableStateOf(true) }
    val clamped = value.coerceIn(valueRange.start, valueRange.endInclusive)
    val latestOnFinished by rememberUpdatedState(onValueChangeFinished)
    val sliderState = rememberSliderState(
        value = clamped,
        trackRange = valueRange,
    )
    LaunchedEffect(clamped) {
        if (sliderState.value != clamped) {
            sliderState.value = clamped
        }
    }
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Slider(
            state = sliderState,
            enabled = !locked,
            onValueChange = { next ->
                if (!locked) {
                    sliderState.value = next
                    onValueChange(next)
                }
            },
            onValueChangeFinished = {
                if (!locked) {
                    latestOnFinished?.invoke()
                }
            },
            modifier = Modifier
                .weight(1f)
                .alpha(if (locked) 0.45f else 1f),
            colors = colors,
        )
        Surface(
            onClick = { locked = !locked },
            shape = RoundedCornerShape(8.dp),
            color = if (locked) theme.surfaceElevated else theme.accent.copy(alpha = 0.16f),
            border = BorderStroke(
                width = 1.dp,
                color = if (locked) theme.border else theme.accent.copy(alpha = 0.6f),
            ),
            modifier = Modifier.size(32.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    painter = painterResource(
                        if (locked) R.drawable.ic_lucide_lock else R.drawable.ic_lucide_unlock,
                    ),
                    contentDescription = if (locked) "Unlock slider" else "Lock slider",
                    tint = if (locked) theme.muted else theme.accent,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
    }
}

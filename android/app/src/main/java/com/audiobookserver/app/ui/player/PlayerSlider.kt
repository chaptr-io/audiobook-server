package com.audiobookserver.app.ui

import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderColors
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier

/**
 * Controlled wrapper around Material3's SliderState-based Slider API that keeps
 * the slider state synchronized when [value] changes externally (e.g. preset selection).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlayerSlider(
    value: Float,
    onValueChange: (Float) -> Unit,
    valueRange: ClosedFloatingPointRange<Float>,
    modifier: Modifier = Modifier,
    colors: SliderColors = SliderDefaults.colors(),
) {
    val clamped = value.coerceIn(valueRange.start, valueRange.endInclusive)
    val sliderState = rememberSliderState(
        value = clamped,
        trackRange = valueRange,
    )
    LaunchedEffect(clamped) {
        if (sliderState.value != clamped) {
            sliderState.value = clamped
        }
    }
    Slider(
        state = sliderState,
        onValueChange = { next ->
            sliderState.value = next
            onValueChange(next)
        },
        modifier = modifier,
        colors = colors,
    )
}

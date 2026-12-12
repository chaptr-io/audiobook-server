package com.audiobookserver.app.ui

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.AnimationVector1D
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

@Composable
internal fun PlayerSheetHeader(
    dragOffsetY: Animatable<Float, AnimationVector1D>,
    dismissThresholdPx: Float,
    dragScope: CoroutineScope,
    isOnline: Boolean,
    isPlayingLocal: Boolean,
    isDownloading: Boolean,
    isDownloaded: Boolean,
    downloadPercentLabel: String?,
    downloadEnabled: Boolean,
    onCollapse: () -> Unit,
    onClosePlayer: () -> Unit,
    onLockControls: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenFileInfo: () -> Unit,
    onDownloadChipClick: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .pointerInput(dismissThresholdPx) {
                detectVerticalDragGestures(
                    onDragEnd = {
                        dragScope.launch {
                            if (dragOffsetY.value > dismissThresholdPx) {
                                onCollapse()
                            }
                            dragOffsetY.animateTo(0f, animationSpec = tween(180))
                        }
                    },
                    onDragCancel = {
                        dragScope.launch {
                            dragOffsetY.animateTo(0f, animationSpec = tween(180))
                        }
                    },
                    onVerticalDrag = { _, dragAmount ->
                        val next = (dragOffsetY.value + dragAmount).coerceAtLeast(0f)
                        dragScope.launch { dragOffsetY.snapTo(next) }
                    },
                )
            },
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .width(40.dp)
                .height(4.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(theme.text.copy(alpha = 0.25f)),
        )
        Spacer(modifier = Modifier.height(6.dp))
        val showDownloadButton =
            isOnline && downloadEnabled && !isDownloaded && !isPlayingLocal && !isDownloading
        Box(modifier = Modifier.fillMaxWidth()) {
            IconButton(
                onClick = onCollapse,
                modifier = Modifier
                    .align(Alignment.CenterStart)
                    .size(36.dp),
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_lucide_chevron_down),
                    contentDescription = "Minimize",
                    tint = theme.textSecondary,
                    modifier = Modifier.size(22.dp),
                )
            }

            if (isDownloading) {
                Surface(
                    color = theme.accent.copy(alpha = 0.14f),
                    shape = RoundedCornerShape(999.dp),
                    border = BorderStroke(1.dp, theme.accent.copy(alpha = 0.45f)),
                    modifier = Modifier
                        .align(Alignment.Center)
                        .clip(RoundedCornerShape(999.dp))
                        .clickable(onClick = onDownloadChipClick),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_download),
                            contentDescription = null,
                            tint = theme.accent,
                            modifier = Modifier.size(12.dp),
                        )
                        Text(
                            text = "Saving ${downloadPercentLabel ?: "..."}",
                            color = theme.accent,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                        )
                    }
                }
            } else if (!isOnline) {
                Text(
                    text = "Offline",
                    color = theme.muted,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    modifier = Modifier.align(Alignment.Center),
                )
            }

            var showHeaderMenu by remember { mutableStateOf(false) }

            Row(
                modifier = Modifier.align(Alignment.CenterEnd),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (showDownloadButton) {
                    IconButton(
                        onClick = onDownloadChipClick,
                        modifier = Modifier.size(36.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_download),
                            contentDescription = "Download for offline",
                            tint = theme.textSecondary,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                IconButton(
                    onClick = {
                        showHeaderMenu = false
                        onLockControls()
                    },
                    modifier = Modifier.size(36.dp),
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_lucide_lock),
                        contentDescription = "Lock controls",
                        tint = theme.textSecondary,
                        modifier = Modifier.size(18.dp),
                    )
                }
                Box {
                    IconButton(
                        onClick = { showHeaderMenu = true },
                        modifier = Modifier.size(36.dp),
                    ) {
                        Icon(
                            painter = painterResource(R.drawable.ic_lucide_more),
                            contentDescription = "Player menu",
                            tint = theme.textSecondary,
                            modifier = Modifier.size(20.dp),
                        )
                    }
                    DropdownMenu(
                        expanded = showHeaderMenu,
                        onDismissRequest = { showHeaderMenu = false },
                        offset = DpOffset(0.dp, 6.dp),
                        shape = RoundedCornerShape(16.dp),
                        containerColor = theme.surface,
                        tonalElevation = 0.dp,
                        shadowElevation = 12.dp,
                        border = BorderStroke(1.dp, theme.border),
                        modifier = Modifier.widthIn(min = 216.dp),
                    ) {
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    painter = painterResource(R.drawable.ic_lucide_sliders),
                                    contentDescription = null,
                                    tint = theme.muted,
                                    modifier = Modifier.size(18.dp),
                                )
                            },
                            text = {
                                Text(
                                    text = "Player settings",
                                    color = theme.text,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            },
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                            onClick = {
                                showHeaderMenu = false
                                onOpenSettings()
                            },
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    painter = painterResource(R.drawable.ic_info),
                                    contentDescription = null,
                                    tint = theme.muted,
                                    modifier = Modifier.size(18.dp),
                                )
                            },
                            text = {
                                Text(
                                    text = "File info",
                                    color = theme.text,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            },
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                            onClick = {
                                showHeaderMenu = false
                                onOpenFileInfo()
                            },
                        )
                        if (isDownloading) {
                            DropdownMenuItem(
                                leadingIcon = {
                                    Icon(
                                        painter = painterResource(R.drawable.ic_lucide_x),
                                        contentDescription = null,
                                        tint = theme.muted,
                                        modifier = Modifier.size(18.dp),
                                    )
                                },
                                text = {
                                    Text(
                                        text = "Cancel download",
                                        color = theme.text,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                },
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                                onClick = {
                                    showHeaderMenu = false
                                    onDownloadChipClick()
                                },
                            )
                        } else if (isOnline && isDownloaded) {
                            DropdownMenuItem(
                                leadingIcon = {
                                    Icon(
                                        painter = painterResource(R.drawable.ic_lucide_trash),
                                        contentDescription = null,
                                        tint = theme.muted,
                                        modifier = Modifier.size(18.dp),
                                    )
                                },
                                text = {
                                    Text(
                                        text = "Remove download",
                                        color = theme.text,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                },
                                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                                onClick = {
                                    showHeaderMenu = false
                                    onDownloadChipClick()
                                },
                            )
                        }
                        HorizontalDivider(
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                            color = theme.border,
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    painter = painterResource(R.drawable.ic_lucide_x),
                                    contentDescription = null,
                                    tint = theme.danger,
                                    modifier = Modifier.size(18.dp),
                                )
                            },
                            text = {
                                Text(
                                    text = "Close player",
                                    color = theme.danger,
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Medium,
                                )
                            },
                            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 2.dp),
                            onClick = {
                                showHeaderMenu = false
                                onClosePlayer()
                                onCollapse()
                            },
                        )
                    }
                }
            }
        }
    }
}

@Composable
internal fun PlayerDownloadCancelDialog(
    title: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = theme.surface,
        titleContentColor = theme.text,
        textContentColor = theme.textSecondary,
        title = { Text("Cancel Download?") },
        text = { Text("Stop downloading \"$title\" for offline listening?") },
        confirmButton = {
            Button(
                onClick = onConfirm,
                colors = ButtonDefaults.buttonColors(
                    containerColor = theme.danger,
                    contentColor = if (theme.isLight) Color.White else theme.bg,
                ),
            ) {
                Text("Cancel Download")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Keep", color = theme.textSecondary)
            }
        },
    )
}

@Composable
internal fun PlayerDownloadRemoveDialog(
    title: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
) {
    val theme = LocalVisualTheme.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = theme.surface,
        titleContentColor = theme.text,
        textContentColor = theme.textSecondary,
        title = { Text("Remove Download?") },
        text = { Text("Remove the offline copy of \"$title\" from this device?") },
        confirmButton = {
            Button(
                onClick = onConfirm,
                colors = ButtonDefaults.buttonColors(
                    containerColor = theme.danger,
                    contentColor = if (theme.isLight) Color.White else theme.bg,
                ),
            ) {
                Text("Remove")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Keep", color = theme.textSecondary)
            }
        },
    )
}

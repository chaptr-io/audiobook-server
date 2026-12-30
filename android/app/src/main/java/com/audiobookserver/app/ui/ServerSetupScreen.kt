package com.audiobookserver.app.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.audiobookserver.app.R
import com.audiobookserver.app.data.SavedServer
import com.audiobookserver.app.data.ServerRegistryHelper
import kotlinx.coroutines.launch

@Composable
fun ServerSetupScreen(
    savedServers: List<SavedServer>,
    activeServerId: String?,
    serverUsernameProvider: (String) -> String?,
    serverDownloadCountProvider: (String) -> Int,
    canCancel: Boolean,
    onValidateUrl: suspend (String) -> Result<String>,
    onAddServer: (normalizedUrl: String, label: String) -> Unit,
    onSelectServer: (SavedServer) -> Unit,
    onAddAccount: (SavedServer) -> Unit,
    onRenameServer: (serverId: String, newLabel: String) -> Unit,
    onRemoveServer: (serverId: String) -> Unit,
    onCancel: () -> Unit,
) {
    var isAddingServer by remember(savedServers.isEmpty()) { mutableStateOf(savedServers.isEmpty()) }
    var urlInput by remember { mutableStateOf("") }
    var labelInput by remember { mutableStateOf("") }
    var isChecking by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var renamingServer by remember { mutableStateOf<SavedServer?>(null) }
    var renameDraft by remember { mutableStateOf("") }
    var removingServer by remember { mutableStateOf<SavedServer?>(null) }
    val scope = rememberCoroutineScope()

    BackHandler(enabled = isAddingServer && savedServers.isNotEmpty()) {
        if (!isChecking) {
            errorMessage = null
            isAddingServer = false
        }
    }

    fun submitNewServer() {
        if (isChecking) return
        isChecking = true
        errorMessage = null
        scope.launch {
            val result = onValidateUrl(urlInput)
            isChecking = false
            result.onSuccess { normalized ->
                val submittedLabel = labelInput
                urlInput = ""
                labelInput = ""
                isAddingServer = false
                onAddServer(normalized, submittedLabel)
            }.onFailure { err ->
                errorMessage = err.message ?: "Could not reach server"
            }
        }
    }

    val theme = LocalVisualTheme.current
    val textFieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = theme.text,
        unfocusedTextColor = theme.text,
        focusedBorderColor = theme.accent,
        unfocusedBorderColor = theme.border,
        focusedLabelColor = theme.accent,
        unfocusedLabelColor = theme.muted,
        cursorColor = theme.accent,
    )

    if (isAddingServer || savedServers.isEmpty()) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(theme.bg),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .background(
                        Brush.radialGradient(
                            colors = listOf(
                                theme.accent.copy(alpha = if (theme.isLight) 0.14f else 0.18f),
                                Color.Transparent,
                            ),
                        ),
                    ),
            )
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding()
                    .imePadding()
                    .verticalScroll(rememberScrollState())
                    .padding(24.dp),
                verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    modifier = Modifier
                        .size(56.dp)
                        .clip(RoundedCornerShape(16.dp))
                        .background(theme.accent.copy(alpha = 0.14f))
                        .border(
                            width = 1.dp,
                            color = theme.accent.copy(alpha = 0.32f),
                            shape = RoundedCornerShape(16.dp),
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_headphones),
                        contentDescription = null,
                        tint = theme.accent,
                        modifier = Modifier.size(28.dp),
                    )
                }
                Spacer(modifier = Modifier.height(14.dp))
                Text(
                    text = if (savedServers.isEmpty()) "Advanced Audiobooks" else "Add Server",
                    color = theme.text,
                    fontSize = 26.sp,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "Enter your server URL (HTTPS or local LAN / Tailscale HTTP)",
                    color = theme.muted,
                    fontSize = 14.sp,
                    textAlign = TextAlign.Center,
                )
                Spacer(modifier = Modifier.height(24.dp))

                Surface(
                    color = theme.surface,
                    shape = RoundedCornerShape(20.dp),
                    border = BorderStroke(1.dp, theme.border),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(20.dp)) {
                        OutlinedTextField(
                            value = labelInput,
                            onValueChange = { labelInput = it },
                            label = { Text("Label (optional)") },
                            placeholder = { Text("e.g. Production or Dev") },
                            singleLine = true,
                            enabled = !isChecking,
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Text,
                                imeAction = ImeAction.Next,
                            ),
                            colors = textFieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )

                        Spacer(modifier = Modifier.height(14.dp))

                        OutlinedTextField(
                            value = urlInput,
                            onValueChange = {
                                urlInput = it
                                errorMessage = null
                            },
                            label = { Text("Server URL") },
                            placeholder = { Text("https://audiobooks.example.com or http://192.168.1.50:3000") },
                            singleLine = true,
                            enabled = !isChecking,
                            keyboardOptions = KeyboardOptions(
                                keyboardType = KeyboardType.Uri,
                                imeAction = ImeAction.Go,
                            ),
                            keyboardActions = KeyboardActions(onGo = { submitNewServer() }),
                            colors = textFieldColors,
                            modifier = Modifier.fillMaxWidth(),
                        )

                        if (isPublicCleartextHttpUrl(urlInput)) {
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                text = "Warning: Using unencrypted HTTP over a non-local address exposes credentials in transit. Use HTTPS for public servers.",
                                color = theme.danger,
                                fontSize = 12.sp,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }

                        errorMessage?.let { message ->
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                text = message,
                                color = theme.danger,
                                fontSize = 13.sp,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }

                        Spacer(modifier = Modifier.height(20.dp))

                        Button(
                            onClick = { submitNewServer() },
                            enabled = !isChecking && urlInput.isNotBlank(),
                            shape = RoundedCornerShape(12.dp),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = theme.accent,
                                contentColor = theme.onAccent,
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(48.dp),
                        ) {
                            if (isChecking) {
                                CircularProgressIndicator(
                                    color = theme.onAccent,
                                    strokeWidth = 2.dp,
                                    modifier = Modifier.size(20.dp),
                                )
                            } else {
                                Text("Connect", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            }
                        }
                    }
                }

                if (savedServers.isNotEmpty() || canCancel) {
                    Spacer(modifier = Modifier.height(12.dp))
                    TextButton(
                        onClick = {
                            errorMessage = null
                            if (savedServers.isNotEmpty()) {
                                isAddingServer = false
                            } else {
                                onCancel()
                            }
                        },
                        enabled = !isChecking,
                    ) {
                        Text(
                            text = if (savedServers.isNotEmpty()) "Back to Servers" else "Cancel",
                            color = theme.muted,
                        )
                    }
                }
            }
        }
        return
    }

    val orderedServers = remember(savedServers) {
        savedServers.sortedBy { it.addedAt }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(theme.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 16.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Servers & Accounts",
                    color = theme.text,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    text = "Each profile keeps its own login and downloads",
                    color = theme.muted,
                    fontSize = 13.sp,
                )
            }
            Spacer(modifier = Modifier.width(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (canCancel) {
                    TextButton(onClick = onCancel) {
                        Text("Done", color = theme.muted)
                    }
                }
                Button(
                    onClick = {
                        errorMessage = null
                        urlInput = ""
                        labelInput = ""
                        isAddingServer = true
                    },
                    shape = RoundedCornerShape(10.dp),
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = theme.accent,
                        contentColor = theme.onAccent,
                    ),
                ) {
                    Text("+ Add", fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
                }
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        val serverMeta by androidx.compose.runtime.produceState(
            initialValue = Pair<Map<String, String?>, Map<String, Int>>(emptyMap(), emptyMap()),
            key1 = orderedServers,
            key2 = activeServerId,
        ) {
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                val usernames = orderedServers.associate { s ->
                    s.id to serverUsernameProvider(s.id)?.takeIf { it.isNotBlank() }
                }
                val counts = orderedServers.associate { s ->
                    s.id to serverDownloadCountProvider(s.id)
                }
                usernames to counts
            }
        }

        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            contentPadding = PaddingValues(bottom = 16.dp),
        ) {
            items(orderedServers, key = { it.id }) { server ->
                val isActive = server.id == activeServerId
                val title = ServerRegistryHelper.displayTitle(server)
                val username = serverMeta.first[server.id]
                val downloadCount = serverMeta.second[server.id] ?: 0

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = theme.surface,
                    border = BorderStroke(
                        width = if (isActive) 1.5.dp else 1.dp,
                        color = if (isActive) theme.accent else theme.border,
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(enabled = !isActive) { onSelectServer(server) },
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(16.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(
                                text = title,
                                color = theme.text,
                                fontSize = 17.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f),
                            )
                            if (isActive) {
                                Spacer(modifier = Modifier.width(8.dp))
                                Box(
                                    modifier = Modifier
                                        .background(theme.accent.copy(alpha = 0.2f), RoundedCornerShape(6.dp))
                                        .padding(horizontal = 8.dp, vertical = 3.dp),
                                ) {
                                    Text(
                                        text = "Active",
                                        color = theme.accent,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                    )
                                }
                            }
                        }

                        Spacer(modifier = Modifier.height(4.dp))
                        Text(
                            text = server.url,
                            color = theme.muted,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )

                        Spacer(modifier = Modifier.height(8.dp))
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Box(
                                modifier = Modifier
                                    .background(
                                        color = if (username != null) theme.surfaceElevated else theme.bg,
                                        shape = RoundedCornerShape(6.dp),
                                    )
                                    .padding(horizontal = 8.dp, vertical = 3.dp),
                            ) {
                                Text(
                                    text = if (username != null) "@$username" else "Not signed in",
                                    color = if (username != null) theme.text else theme.muted,
                                    fontSize = 12.sp,
                                    fontWeight = if (username != null) FontWeight.Medium else FontWeight.Normal,
                                )
                            }
                            if (downloadCount > 0) {
                                Text(
                                    text = if (downloadCount == 1) "1 offline book" else "$downloadCount offline books",
                                    color = theme.muted,
                                    fontSize = 12.sp,
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                TextButton(
                                    onClick = { onAddAccount(server) },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                ) {
                                    Text("+ Account", color = theme.accent, fontSize = 13.sp)
                                }
                                TextButton(
                                    onClick = {
                                        renameDraft = server.label
                                        renamingServer = server
                                    },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                ) {
                                    Text("Rename", color = theme.textSecondary, fontSize = 13.sp)
                                }
                                TextButton(
                                    onClick = { removingServer = server },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                ) {
                                    Text("Remove", color = theme.danger, fontSize = 13.sp)
                                }
                            }

                            if (!isActive) {
                                OutlinedButton(
                                    onClick = { onSelectServer(server) },
                                    border = BorderStroke(1.dp, theme.accent),
                                    shape = RoundedCornerShape(8.dp),
                                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                                ) {
                                    Text("Switch", color = theme.accent, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    val pendingRename = renamingServer
    if (pendingRename != null) {
        AlertDialog(
            onDismissRequest = { renamingServer = null },
            containerColor = theme.surface,
            title = { Text("Rename Server", color = theme.text) },
            text = {
                Column {
                    Text(
                        text = pendingRename.url,
                        color = theme.muted,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    OutlinedTextField(
                        value = renameDraft,
                        onValueChange = { renameDraft = it },
                        label = { Text("Label") },
                        placeholder = { Text("Leave blank to use host name") },
                        singleLine = true,
                        colors = textFieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            confirmButton = {
                val renameHasChanges = renameDraft.trim() != pendingRename.label.trim()
                TextButton(
                    enabled = renameHasChanges,
                    onClick = {
                        onRenameServer(pendingRename.id, renameDraft)
                        renamingServer = null
                    },
                ) {
                    Text(
                        "Save",
                        color = if (renameHasChanges) theme.accent else theme.muted,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { renamingServer = null }) {
                    Text("Cancel", color = theme.muted)
                }
            },
        )
    }

    val pendingRemove = removingServer
    if (pendingRemove != null) {
        val count by androidx.compose.runtime.produceState(initialValue = 0, key1 = pendingRemove.id) {
            value = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                serverDownloadCountProvider(pendingRemove.id)
            }
        }
        val title = ServerRegistryHelper.displayTitle(pendingRemove)
        AlertDialog(
            onDismissRequest = { removingServer = null },
            containerColor = theme.surface,
            title = { Text("Remove $title?", color = theme.text) },
            text = {
                Text(
                    text = buildString {
                        append("This removes ")
                        append(pendingRemove.url)
                        append(" from this device, along with its saved login session, offline sync queue")
                        if (count > 0) {
                            append(", and ")
                            append(if (count == 1) "1 downloaded book" else "$count downloaded books")
                        }
                        append(".")
                    },
                    color = theme.textSecondary,
                    fontSize = 14.sp,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onRemoveServer(pendingRemove.id)
                        removingServer = null
                    },
                ) {
                    Text("Remove", color = theme.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { removingServer = null }) {
                    Text("Cancel", color = theme.muted)
                }
            },
        )
    }
}

internal fun isPublicCleartextHttpUrl(rawUrl: String): Boolean {
    val trimmed = rawUrl.trim()
    if (!trimmed.startsWith("http://", ignoreCase = true)) return false
    val host = runCatching { java.net.URI(trimmed).host?.lowercase() }.getOrNull()
        ?.trim('[', ']')
        ?: return false
    if (host.isEmpty()) return false
    if (host == "localhost" || host == "::1" || host.endsWith(".local") || host.endsWith(".lan") || host.endsWith(".internal")) {
        return false
    }
    val ipv4Parts = host.split('.')
    if (ipv4Parts.size == 4 && ipv4Parts.all { it.toIntOrNull() in 0..255 }) {
        val a = ipv4Parts[0].toInt()
        val b = ipv4Parts[1].toInt()
        if (a == 127 || a == 10) return false
        if (a == 192 && b == 168) return false
        if (a == 172 && b in 16..31) return false
        if (a == 100 && b in 64..127) return false // Tailscale / CGNAT
        if (a == 169 && b == 254) return false // Link-local
    }
    return true
}

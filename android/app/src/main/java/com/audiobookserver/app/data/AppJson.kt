package com.audiobookserver.app.data

import kotlinx.serialization.json.Json

/**
 * Shared JSON serializer configured for API DTOs, local stores, and WebView bridge payloads.
 */
object AppJson {
    val instance: Json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }
}

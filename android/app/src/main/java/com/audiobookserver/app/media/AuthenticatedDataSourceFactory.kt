package com.audiobookserver.app.media

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.audiobookserver.app.data.ApiClient
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

@OptIn(UnstableApi::class)
class AuthenticatedDataSourceFactory(
    private val apiClient: ApiClient,
) : DataSource.Factory {

    private val streamingClient: OkHttpClient = apiClient.sharedHttpClient.newBuilder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(0, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .addInterceptor { chain ->
            val original = chain.request()
            val token = apiClient.currentAccessToken()
            val firstReq = if (!token.isNullOrBlank()) {
                original.newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                original
            }
            val response = chain.proceed(firstReq)
            if (response.code == 401) {
                val refreshed = runBlocking {
                    withTimeoutOrNull(10_000L) {
                        apiClient.refreshTokens(force = false, failedAccessToken = token)
                    } ?: false
                }
                if (refreshed) {
                    val newToken = apiClient.currentAccessToken()
                    if (!newToken.isNullOrBlank()) {
                        response.close()
                        val retryReq = original.newBuilder()
                            .header("Authorization", "Bearer $newToken")
                            .build()
                        return@addInterceptor chain.proceed(retryReq)
                    }
                }
            }
            response
        }
        .build()

    private val delegate = OkHttpDataSource.Factory(streamingClient)

    override fun createDataSource(): DataSource = delegate.createDataSource()
}

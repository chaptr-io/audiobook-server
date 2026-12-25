package com.audiobookserver.app.media

import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import com.audiobookserver.app.data.ApiClient
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import java.util.concurrent.TimeUnit

@OptIn(UnstableApi::class)
class AuthenticatedDataSourceFactory(
    private val apiClient: ApiClient,
) : DataSource.Factory {

    private val streamingClient: OkHttpClient = apiClient.sharedHttpClient.newBuilder()
        .dispatcher(Dispatcher())
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .callTimeout(0, TimeUnit.SECONDS)
        .followSslRedirects(false)
        .retryOnConnectionFailure(true)
        .addInterceptor { chain ->
            val original = chain.request()
            val isSameOrigin = apiClient.isSameOriginAsServer(original.url.toString())
            val token = if (isSameOrigin) apiClient.currentAccessToken() else null
            val firstReq = if (!token.isNullOrBlank()) {
                original.newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                original
            }
            val response = chain.proceed(firstReq)
            if (response.code == 401 && isSameOrigin && !chain.call().isCanceled()) {
                val protocol = response.protocol
                val message = response.message
                response.close()
                val refreshed = runBlocking {
                    withTimeoutOrNull(10_000L) {
                        apiClient.refreshTokens(force = false, failedAccessToken = token)
                    } ?: false
                }
                if (refreshed && !chain.call().isCanceled() && apiClient.isSameOriginAsServer(original.url.toString())) {
                    val newToken = apiClient.currentAccessToken()
                    if (!newToken.isNullOrBlank()) {
                        val retryReq = original.newBuilder()
                            .header("Authorization", "Bearer $newToken")
                            .build()
                        return@addInterceptor chain.proceed(retryReq)
                    }
                }
                return@addInterceptor Response.Builder()
                    .request(firstReq)
                    .protocol(protocol)
                    .code(401)
                    .message(message)
                    .body("".toResponseBody(null))
                    .build()
            }
            response
        }
        .build()

    private val delegate = OkHttpDataSource.Factory(streamingClient)

    override fun createDataSource(): DataSource = delegate.createDataSource()
}

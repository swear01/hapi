package app.hapi.data.net

import java.io.IOException
import java.io.InterruptedIOException
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertFailsWith
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer

// Supplemental observation only. The workflow runs the original regression separately.
class RouterTimingProbeTest {
    @Test
    fun compareInterceptionTimeToTheCallDeadline() {
        MockWebServer().use { server ->
            server.start()
            val origin = server.url("/")
            val primary = origin.toString().removeSuffix("/")
            val fallback = "http://localhost:1"
            for (delayMs in listOf(0L, 25L, 0L, 25L)) {
                val router = HubEndpointRouter(primary, listOf(fallback), healthProbe = { false })
                var routerStarted = 0L
                var caught = 0L
                var transportError = ""
                val client = OkHttpClient.Builder()
                    .callTimeout(150, TimeUnit.MILLISECONDS)
                    .addInterceptor { chain ->
                        if (delayMs != 0L) Thread.sleep(delayMs)
                        routerStarted = System.nanoTime()
                        chain.proceed(chain.request())
                    }
                    .addInterceptor(EndpointRewriteInterceptor(origin, router))
                    .addInterceptor { chain ->
                        try {
                            chain.proceed(chain.request())
                        } catch (error: IOException) {
                            caught = System.nanoTime()
                            transportError = error.javaClass.simpleName
                            throw error
                        }
                    }
                    .build()
                repeat(3) { index ->
                    server.enqueue(MockResponse().setHeadersDelay(2, TimeUnit.SECONDS).setBody("hung"))
                    val call = client.newCall(Request.Builder().url(server.url("/deadline")).build())
                    val started = System.nanoTime()
                    val error = assertFailsWith<InterruptedIOException> { call.execute().close() }
                    val ended = System.nanoTime()
                    println(
                        "ROUTER_TRACE delayMs=$delayMs index=$index " +
                            "elapsedUs=${(ended - started) / 1000} " +
                            "beforeRouterUs=${(routerStarted - started) / 1000} " +
                            "insideUs=${(caught - routerStarted) / 1000} " +
                            "inner=$transportError outer=${error.message} cancelled=${call.isCanceled()}",
                    )
                }
                println("ROUTER_RESULT delayMs=$delayMs fallback=${router.isOnFallback}")
                router.close()
                client.connectionPool.evictAll()
            }
        }
    }
}

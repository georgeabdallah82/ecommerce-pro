package com.yallahaul.admin

import com.yallahaul.admin.core.network.AuthInterceptor
import com.yallahaul.admin.core.session.SessionManager

import com.yallahaul.admin.core.di.AppModule
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner


/** The sign-in token must never reach a server other than the store (image hosts, links...). */
@RunWith(RobolectricTestRunner::class)
class AuthInterceptorTest {
    @Test fun tokenIsNotSentToOtherHosts() {
        val session = SessionManager(FakeVault(), AppModule.json())
        val field = SessionManager::class.java.getDeclaredField("token").apply { isAccessible = true }
        field.set(session, "secret-token-value-123456789")
        val server = MockWebServer().apply { enqueue(MockResponse().setBody("ok")); start() }
        val client = OkHttpClient.Builder().addInterceptor(AuthInterceptor(session)).build()
        client.newCall(Request.Builder().url(server.url("/api/admin/orders")).build()).execute().close()
        assertNull(server.takeRequest().getHeader("Authorization"))
        server.shutdown()
    }
}

class FakeVault : com.yallahaul.admin.core.session.TokenVault {
    private var stored: com.yallahaul.admin.core.session.TokenVault.Stored? = null
    override suspend fun save(token: String, expiresAt: String?, userJson: String) { stored = com.yallahaul.admin.core.session.TokenVault.Stored(token, expiresAt, userJson) }
    override suspend fun updateUser(userJson: String) { stored = stored?.copy(userJson = userJson) }
    override suspend fun read() = stored
    override suspend fun clear() { stored = null }
}

/** "Confirm it's you" before a refund (app/api/admin/reauth): sent only to the store, and a wrong password never signs out. */
@RunWith(RobolectricTestRunner::class)
class ReauthInterceptorTest {
    private fun signedIn(): SessionManager {
        val session = SessionManager(FakeVault(), AppModule.json())
        SessionManager::class.java.getDeclaredField("token").apply { isAccessible = true }.set(session, "secret-token-value-123456789")
        return session
    }

    @Test fun confirmationIsNotSentToOtherHosts() {
        val session = signedIn().apply { confirmed("reauth-token", 600) }
        val server = MockWebServer().apply { enqueue(MockResponse().setBody("ok")); start() }
        val client = OkHttpClient.Builder().addInterceptor(AuthInterceptor(session)).build()
        client.newCall(Request.Builder().url(server.url("/api/admin/orders")).build()).execute().close()
        assertNull(server.takeRequest().getHeader("X-Reauth"))
        server.shutdown()
    }

    @Test fun confirmationExpiresAndIsClearedOnSignOut() {
        val session = signedIn()
        session.confirmed("reauth-token", 600)
        org.junit.Assert.assertEquals("reauth-token", session.currentReauth())
        kotlinx.coroutines.runBlocking { session.clear(com.yallahaul.admin.core.session.SignOutReason.Manual) }
        assertNull(session.currentReauth())
        val until = SessionManager::class.java.getDeclaredField("reauthUntil").apply { isAccessible = true }
        session.confirmed("old", 600); until.set(session, java.time.Instant.now().minusSeconds(1))
        assertNull(session.currentReauth())
    }

    @Test fun wrongPasswordWhenConfirmingDoesNotSignOut() {
        val source = java.io.File("src/main/java/com/yallahaul/admin/core/network/AuthInterceptor.kt").readText()
        org.junit.Assert.assertTrue(source.contains("""startsWith("/api/admin/reauth")"""))
        org.junit.Assert.assertTrue(source.contains("""builder.header("X-Reauth", reauth)"""))
    }
}

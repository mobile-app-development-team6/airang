package com.airang.app.hosted

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.ui.AText
import com.airang.app.ui.AirangTheme
import com.airang.app.ui.PrimaryButton
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test

class HostedSlowReadsTest {
    @get:Rule val compose = createComposeRule()

    @Test fun backgroundSessionExpiryClearsHomeDuringAnUnrelatedRequest() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val stopped = CountDownLatch(1)
        val user = requestKey()
        val api = HostedApi(Transport { _, path, _, _ ->
            when (path) {
                "auth/options" -> "{}"
                "users/me/profile" -> """{"id":"$user","displayName":"보호자","email":"qa@example.test"}"""
                "users/me/settings" -> """{"notificationsEnabled":false,"weeklyReportEnabled":true,"locale":"ko"}"""
                "users/me/auth-methods" -> """{"passwordEnabled":true,"googleLinked":false}"""
                "families" -> "[]"
                "users/me/consents" -> {
                    entered.countDown()
                    try { check(release.await(15, TimeUnit.SECONDS)) } finally { stopped.countDown() }
                    """{"items":[]}"""
                }
                "background", "auth/refresh" -> throw ApiError(401, "INVALID_TOKEN")
                else -> error("Unexpected request $path")
            }
        }, MemorySessions().apply { save(Tokens("old", "r", Long.MAX_VALUE)) })
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext as android.app.Application
        val vm = compose.runOnUiThread { HostedAccountModel(app, SessionVault(app), api) { _, _, _ -> error("Unexpected Google login") } }
        try {
            compose.waitUntil(10_000) { vm.state.value.data != null && !vm.state.value.busy }
            runBlocking { StoryCaptureStore(app, user, "family").save("voice", StoryWav.encode(ByteArray(StoryWav.rate * 2)), false) }
            compose.runOnUiThread { vm.policies() }
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            assertTrue(vm.state.value.busy)
            val failure = runBlocking { runCatching { api.request("GET", "background") }.exceptionOrNull() }
            assertEquals("SESSION_EXPIRED", (failure as ApiError).code)
            compose.waitUntil(5_000) { !vm.state.value.signedIn && !vm.state.value.busy }
            assertNull(vm.state.value.data)
            assertNull(vm.state.value.form)
            assertNull(vm.desk)
            assertNull(runBlocking { StoryCaptureStore(app, user, "family").read("voice") })
            assertTrue(stopped.await(5, TimeUnit.SECONDS))
        } finally {
            release.countDown()
            StoryCaptureStore.clearUser(app, user)
        }
    }

    @Test fun leavingDetailCancelsFivePhotosAndTheLastFavoritePage() {
        val allStarted = CountDownLatch(6)
        val release = CountDownLatch(1)
        val finished = CountDownLatch(6)
        fun waitForExit() {
            allStarted.countDown()
            try { check(release.await(15, TimeUnit.SECONDS)) }
            finally { finished.countDown() }
        }
        val transport = object : Transport, MediaTransport {
            override fun send(method: String, path: String, body: JSONObject?, bearer: String?): String {
                if (path == "users/me") return "independent read"
                require(path.startsWith("users/me/favorites?"))
                val after = path.substringAfter("cursor=", "0").toInt()
                val rows = (after + 1..after + 50).map { json("id" to it.toString().padStart(3, '0')) }
                val result = json("items" to JSONArray(rows))
                if (after == 100) waitForExit() else result.put("nextCursor", rows.last().getString("id"))
                return result.toString()
            }
            override fun audio(id: String, bearer: String): ByteArray {
                waitForExit()
                return byteArrayOf()
            }
            override fun upload(path: String, key: String, purpose: String, wav: ByteArray, bearer: String): String =
                error("Unexpected write")
        }
        val api = HostedApi(transport, MemorySessions().apply { save(Tokens("a", "r", Long.MAX_VALUE)) })
        val run: (suspend () -> Unit) -> Unit = { error("A background read blocked navigation") }
        val my = MyServices(api, run)
        val family = FamilyDetails(Family("f", "우리 가족", true), emptyList(), emptyList(), emptyList(), null)
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val desk = FamilyWorkspace(context, family, requestKey(), api, my, run) {}
        try {
            compose.setContent {
                var detail by remember { mutableStateOf(true) }
                AirangTheme {
                    if (detail) Column {
                        PrimaryButton("목록으로", { detail = false })
                        FavoriteButton(my, "150", "story", busy = false)
                        repeat(5) { ServerPhoto("photo-$it", desk) }
                    } else AText("목록", 16)
                }
            }
            assertTrue("All six reads must run concurrently", allStarted.await(8, TimeUnit.SECONDS))
            assertEquals("independent read", runBlocking { api.request("GET", "users/me") })
            compose.onNodeWithText("목록으로").assertIsEnabled().performClick()
            compose.onNodeWithText("목록").assertExists()
            assertTrue("Leaving the screen must cancel pending reads", finished.await(5, TimeUnit.SECONDS))
            assertFalse(my.saved.containsKey("150"))
        } finally { release.countDown() }
    }
}

package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class HostedInviteProfileTest {
    @Test fun previewIsSeparateFromAcceptAndInviteRoleIsExplicit() = runBlocking {
        val calls = mutableListOf<String>()
        val transport = Transport { _, path, body, _ ->
            calls += path
            when (path) {
                "invites/preview" -> json("familyId" to "family", "familyName" to "우리 가족", "role" to "owner", "expiresAt" to "2026-12-01T00:00:00Z", "alreadyMember" to false).toString()
                "invites/accept" -> json("familyId" to "family").toString()
                "families/family/invites" -> { assertEquals("owner",body!!.getString("role")); assertTrue(body.has("idempotencyKey")); json("id" to "invite", "expiresAt" to "2026-12-01T00:00:00Z", "token" to "x".repeat(43)).toString() }
                else -> error("Unexpected route: $path")
            }
        }
        val store = MemorySessions().apply { save(Tokens("access","refresh",Long.MAX_VALUE)) }
        val repo = AccountRepository(InstrumentationRegistry.getInstrumentation().targetContext,HostedApi(transport,store))
        val me = UUID.randomUUID().toString()
        try {
            assertEquals("우리 가족",repo.preview("x".repeat(43)).getString("familyName"))
            assertEquals(listOf("invites/preview"),calls)
            assertEquals("family",repo.join("x".repeat(43)))
            repo.invite(me,"family","owner")
            assertEquals(listOf("invites/preview","invites/accept","families/family/invites"),calls)
        } finally { clearUserFiles(InstrumentationRegistry.getInstrumentation().targetContext,me) }
    }
    @Test fun profileFieldsAreLoadedAndSentToPrivateProfileRoute() = runBlocking {
        val me = UUID.randomUUID().toString()
        var saved: JSONObject? = null
        val transport = Transport { method,path,body,_ -> when(path) {
            "users/me/profile" -> if(method == "PATCH") {saved=body;"{}"} else json("id" to me,"email" to "test@example.test","displayName" to "보호자","addressAs" to "엄마","neighborhood" to "동작구").toString()
            "users/me/settings" -> json("notificationsEnabled" to true,"weeklyReportEnabled" to true,"locale" to "ko").toString()
            "users/me/auth-methods" -> json("passwordEnabled" to true,"googleLinked" to false).toString()
            "families" -> "[]"
            else -> error("Unexpected route: $path")
        } }
        val store = MemorySessions().apply { save(Tokens("access","refresh",Long.MAX_VALUE)) }
        val repo = AccountRepository(InstrumentationRegistry.getInstrumentation().targetContext,HostedApi(transport,store))
        try {
            assertEquals("엄마",repo.load().me.addressAs)
            assertEquals("동작구",repo.load().me.neighborhood)
            repo.profile("보호자","아빠","")
            assertEquals("아빠",saved!!.getString("addressAs"))
            assertEquals("",saved!!.getString("neighborhood"))
        } finally { clearUserFiles(InstrumentationRegistry.getInstrumentation().targetContext,me) }
    }
}

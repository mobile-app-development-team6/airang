package com.airang.app.hosted

import androidx.test.platform.app.InstrumentationRegistry
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

internal class DeploymentAccount {
    val email = "airang-qa-${UUID.randomUUID()}@example.com"
    val password = UUID.randomUUID().toString()
    val store = MemorySessions()
    val api = HostedApi(RenderTransport(), store)
    val repo = AccountRepository(InstrumentationRegistry.getInstrumentation().targetContext, api)
    suspend fun register() = api.authenticate(email, password, "테스트 보호자")
    suspend fun cleanup() {
        if (!api.signedIn()) api.authenticate(email, password, null)
        val result = JSONObject(api.request("DELETE", "users/me", json("password" to password, "confirm" to true)))
        val url = URL("$HOSTED_API_BASE/account-deletions/${result.getString("id")}")
        repeat(20) {
            val connection = url.openConnection() as HttpURLConnection
            try {
                connection.instanceFollowRedirects = false
                connection.connectTimeout = 20_000
                connection.readTimeout = 90_000
                connection.setRequestProperty("X-Deletion-Receipt", result.getString("receipt"))
                val body = connection.inputStream.bufferedReader().use { it.readText() }
                if (JSONObject(body).getString("state") == "completed") return
            } finally { connection.disconnect() }
            delay(1500)
        }
        error("Account cleanup did not complete")
    }
}

/** Explicit opt-in only. Creates its own accounts and verifies both deletion receipts. */
class HostedDeploymentTest {
    @Test fun hostedIdentityRoundTrip() = runBlocking {
        assumeTrue(InstrumentationRegistry.getArguments().getString("hostedWrites") == "true")
        val owner = DeploymentAccount()
        val guest = DeploymentAccount()
        val registered = mutableListOf<DeploymentAccount>()
        try {
            for (person in listOf(owner, guest)) {
                person.register()
                registered.add(person)
            }
            owner.api.logout()
            assertFalse(owner.api.signedIn())
            owner.api.authenticate(owner.email, owner.password, null)
            val tokens = owner.store.load()!!
            owner.store.save(Tokens(tokens.access, tokens.refresh, 0))
            val initial = owner.repo.load()
            assertTrue(initial.families.isEmpty())
            val me = initial.me.id
            val family = owner.repo.createFamily(me, "통합 검증 가족")
            val invite = owner.repo.invite(me, family)
            assertEquals("active", owner.repo.inviteStatus(family, invite.id).state)
            assertEquals(family, guest.repo.join(invite.token))
            assertEquals("used", owner.repo.inviteStatus(family, invite.id).state)
            assertTrue(owner.repo.invites(family, null).items.any { it.id == invite.id && it.state == "used" })
            val guestData = guest.repo.load()
            assertFalse(guestData.selected!!.family.owner)
            val member = guestData.me.id
            owner.repo.member(family, member, true)
            assertTrue(guest.repo.load().selected!!.family.owner)
            owner.repo.member(family, member, false)
            owner.repo.revoke(family, invite.id)
            owner.repo.member(family, member, null)
            assertTrue(guest.repo.load().families.isEmpty())

            owner.repo.profile("수정된 이름")
            val settings = Settings(false, false, "en")
            owner.repo.settings(settings)
            owner.repo.child(me, family, null, "별이", "2022-03-02")
            owner.repo.supply(me, family, null, "색종이", true)
            val loaded = owner.repo.load(family)
            assertEquals("수정된 이름", loaded.me.name)
            assertEquals(settings, loaded.me.settings)
            val child = loaded.selected!!.children.single().id
            val supply = loaded.selected.supplies.single().id
            owner.repo.child(me, family, child, "달이", "2022-03-03")
            owner.repo.supply(me, family, supply, "종이", false)
            val edited = owner.repo.load(family).selected!!
            assertEquals("달이", edited.children.single().name)
            assertFalse(edited.supplies.single().available)
            owner.repo.removeChild(family, child)
            owner.repo.removeSupply(family, supply)
            val empty = owner.repo.load(family).selected!!
            assertTrue(empty.children.isEmpty() && empty.supplies.isEmpty())
        } finally {
            val failures = registered.asReversed().mapNotNull { runCatching { it.cleanup() }.exceptionOrNull() }
            failures.firstOrNull()?.let { throw it }
        }
    }
}

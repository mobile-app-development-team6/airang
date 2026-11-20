package com.airang.app

import android.content.Context
import androidx.test.platform.app.InstrumentationRegistry
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class IdentityStorageTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext
    @Test fun accountFamilyAndRolePersistAcrossRepositoryRestart() = runBlocking {
        val name="identity_test_${UUID.randomUUID()}"
        try {
            val storage=LocalIdentityStorage(context,name);val r=MockIdentityRepository(storage,latencyMs=0)
            r.register("a@example.com","never-store-this-password",true);r.createFamily();r.saveChild(ChildProfile("하루","2022-06",17));r.saveSupplies(setOf("블록"));r.finishSetup()
            val expected=r.issueInvite(FamilyRole.GRANDPARENT)
            assertEquals(expected,MockIdentityRepository(LocalIdentityStorage(context,name),latencyMs=0).load())
            val raw=context.getSharedPreferences(name,Context.MODE_PRIVATE).getString("data","")!!
            assertFalse(raw.contains("never-store-this-password"));assertFalse(raw.contains("password",ignoreCase=true))
        } finally { context.deleteSharedPreferences(name) }
    }
    @Test fun corruptDataFailsClosedAndKeepsOriginalBytes() = runBlocking {
        val name="identity_test_${UUID.randomUUID()}";val prefs=context.getSharedPreferences(name,Context.MODE_PRIVATE)
        try {
            prefs.edit().putString("data","broken-json").commit()
            val r=MockIdentityRepository(LocalIdentityStorage(context,name),latencyMs=0)
            assertTrue(runCatching { r.load() }.isFailure);assertTrue(runCatching { r.register("a@example.com","test-password-123",true) }.isFailure)
            assertEquals("broken-json",prefs.getString("data",null))
        } finally { context.deleteSharedPreferences(name) }
    }
    @Test fun draftsAreAccountScopedAndRoundTripWithoutSecrets() {
        val name="identity_test_${UUID.randomUUID()}"
        try {
            val storage=LocalIdentityDraftStorage(context,name)
            val a=IdentityDraft(screen=IdentityScreen.CHILD,childName="작성 중",birthMonth="2022-06",birthDay=17,supplies=setOf("블록"),editing=true)
            val b=IdentityDraft(screen=IdentityScreen.SIGNUP,signupEmail="other@example.com",adult=true)
            storage.write("a",a);storage.write("b",b)
            val restarted=LocalIdentityDraftStorage(context,name)
            assertEquals(a,restarted.read("a"));assertEquals(b,restarted.read("b"));assertEquals(IdentityDraft(),restarted.read(null))
        } finally { context.deleteSharedPreferences(name) }
    }
}

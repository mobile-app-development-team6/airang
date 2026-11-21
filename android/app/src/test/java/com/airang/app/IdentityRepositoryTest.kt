package com.airang.app

import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.*
import kotlinx.coroutines.test.runTest
import org.junit.Assert.*
import org.junit.Test
import java.time.YearMonth

internal class MemoryIdentityStorage : IdentityStorage {
    var value: IdentityData? = null
    var failRead = false
    var failWrite = false
    override suspend fun read(): IdentityData? { check(!failRead) { "read failure" }; return value }
    override suspend fun write(value: IdentityData) { check(!failWrite) { "write failure" }; this.value = value }
}
internal class MemoryIdentityDrafts : IdentityDraftStorage {
    val values = mutableMapOf<String?, IdentityDraft>()
    override fun read(userId: String?) = values[userId] ?: IdentityDraft()
    override fun write(userId: String?, draft: IdentityDraft) { values[userId] = draft }
}

class IdentityRepositoryTest {
    private val password = "airang-demo-2026"
    private val month = YearMonth.of(2026, 11)
    private fun repo(disk: MemoryIdentityStorage = MemoryIdentityStorage(), legacy: Boolean = false) = MockIdentityRepository(disk, legacy, 0, { 100_000 }, { month })
    private suspend fun owner(r: MockIdentityRepository): IdentityData {
        r.register("owner@example.com", password, true); r.createFamily()
        r.saveChild(ChildProfile("하루", "2022-06")); r.saveSupplies(setOf("종이컵")); return r.finishSetup()
    }
    @Test fun firstInstallAndLegacyInstallHaveDifferentEntryPoints() = runTest {
        assertEquals(IdentityScreen.START, IdentityRules.entry(repo().load()))
        val migrated = repo(legacy = true).load()
        assertEquals("mock-parent", migrated.activeUserId)
        assertEquals(IdentityScreen.MAIN, IdentityRules.entry(migrated))
        val c = FamilyPlayContext(migrated.family!!.id, migrated.activeUserId!!, migrated.family!!.child!!, "아빠", emptySet())
        assertEquals("airang_records_v1", c.recordsName); assertEquals("airang_session_v1", c.sessionName)
    }
    @Test fun signupNormalizesEmailAndRejectsDuplicateWithoutSwitchingAccount() = runTest {
        val r = repo(); val first = r.register(" Parent@Example.com ", password, true)
        assertEquals("parent@example.com", first.account!!.email)
        assertTrue(runCatching { r.register("PARENT@example.com", password, true) }.exceptionOrNull() is IdentityFailure)
        assertEquals(first, r.load())
    }
    @Test fun rejectsMissingConsentAndInvalidCredentials() = runTest {
        val r = repo()
        assertTrue(runCatching { r.register("a@example.com", password, false) }.isFailure)
        assertTrue(runCatching { r.register("invalid", password, true) }.isFailure)
        assertTrue(runCatching { r.register("a@example.com", "short", true) }.isFailure)
        assertNull(r.load().activeUserId)
    }
    @Test fun passwordLengthMatchesServerBoundariesWithoutChangingInput() {
        for (character in listOf("a", "가", "😀", "❤️")) {
            assertFalse(IdentityRules.validPassword(character.repeat(7)))
            assertTrue(IdentityRules.validPassword(character.repeat(8)))
            assertTrue(IdentityRules.validPassword(character.repeat(128)))
            assertFalse(IdentityRules.validPassword(character.repeat(129)))
        }
        assertTrue(IdentityRules.validPassword(" 123456 "))
    }

    @Test fun mockLoginOnlyChecksFormShapeAndNeverPersistsPassword() = runTest {
        val disk = MemoryIdentityStorage(); val r = repo(disk)
        r.register("a@example.com", password, true); r.logout()
        val restarted = repo(disk).login("a@example.com", "another-mock-password")
        assertEquals("a@example.com", restarted.account!!.email)
        assertFalse(disk.value.toString().contains(password))
        assertTrue(runCatching { r.login("missing@example.com", password) }.isFailure)
    }
    @Test fun doubleFamilyCreationIsIdempotentAndNeverDuplicatesChild() = runTest {
        val r = repo(); r.register("a@example.com", password, true)
        coroutineScope { repeat(6) { launch { r.createFamily() } } }
        assertEquals(2, r.load().families.size) // one demo + one real local test family
        r.saveChild(ChildProfile("하루", "2022-06")); r.saveChild(ChildProfile("별이", "2022-07"))
        assertEquals("별이", r.load().family!!.child!!.name)
        assertEquals(SetupStep.SUPPLIES, r.load().family!!.step)
    }
    @Test fun ageBoundariesFutureMonthsAndEmptyMaterialsAreHandled() = runTest {
        assertEquals(3, ChildProfile("아이", "2022-12").age(month))
        assertEquals(4, ChildProfile("아이", "2022-11").age(month))
        assertNotNull(IdentityRules.childError("아이", "2026-12", month))
        assertNotNull(IdentityRules.childError("아이", "2022-13", month))
        val r=repo(); r.register("a@example.com",password,true); r.createFamily()
        assertTrue(runCatching { r.saveChild(ChildProfile("아이", "2026-12")) }.isFailure)
        r.saveChild(ChildProfile("아이","2022-11")); r.saveSupplies(emptySet())
        assertTrue(r.load().family!!.supplies.isEmpty()); assertEquals(SetupStep.INVITE,r.load().family!!.step)
    }
    @Test fun writeFailurePreservesPreviousFamilyAndAllowsRetry() = runTest {
        val disk=MemoryIdentityStorage();val r=repo(disk);val before=owner(r)
        disk.failWrite=true
        assertTrue(runCatching { r.saveChild(ChildProfile("변경", "2021-06")) }.isFailure)
        assertEquals(before,disk.value)
        disk.failWrite=false;r.saveChild(ChildProfile("변경","2021-06"))
        assertEquals("변경",r.load().family!!.child!!.name)
    }
    @Test fun readFailureNeverOverwritesExistingFamily() = runTest {
        val disk=MemoryIdentityStorage();val r=repo(disk);val before=owner(r)
        disk.failRead=true
        assertTrue(runCatching { r.load() }.isFailure)
        assertTrue(runCatching { r.saveSupplies(emptySet()) }.isFailure)
        assertEquals(before,disk.value)
    }
    @Test fun invitePreviewDoesNotJoinAndJoinUsesCodeRole() = runTest {
        val r=repo();r.register("grand@example.com",password,true)
        val p=r.previewInvite(" air 240 ")
        assertEquals(FamilyRole.GRANDPARENT,p.invite.role);assertNull(r.load().family)
        val joined=r.acceptInvite(p.invite.code)
        assertEquals("demo-family",joined.family!!.id);assertEquals("지우",joined.family!!.child!!.name)
        assertEquals(FamilyRole.GRANDPARENT,joined.member!!.role)
        assertFalse(joined.canManage)
        assertTrue(runCatching { r.acceptInvite(p.invite.code) }.exceptionOrNull()!!.message!!.contains("이미 참여"))
    }
    @Test fun parentAndGrandparentCannotEditOrInvite() = runTest {
        for(code in listOf("AIR240","AIR241")) {
            val r=repo();r.register("guest@example.com",password,true);r.acceptInvite(code)
            assertTrue(runCatching { r.saveChild(ChildProfile("변경","2021-01")) }.isFailure)
            assertTrue(runCatching { r.saveSupplies(emptySet()) }.isFailure)
            assertTrue(runCatching { r.issueInvite(FamilyRole.PARENT) }.isFailure)
        }
    }
    @Test fun expiryAndRevocationAreRecheckedAfterPreview() = runTest {
        val disk=MemoryIdentityStorage();var now=100_000L
        val r=MockIdentityRepository(disk,false,0,{now},{month},1000)
        r.register("guest@example.com",password,true);r.previewInvite("AIR240");now+=1001
        assertTrue(runCatching { r.acceptInvite("AIR240") }.exceptionOrNull()!!.message!!.contains("만료"))
        assertNull(r.load().family)
        r.logout();r.login("caregiver@example.com",password);val new=r.issueInvite(FamilyRole.PARENT).invites.last()
        r.logout();r.login("guest@example.com",password)
        assertTrue(runCatching { r.previewInvite("AIR241") }.exceptionOrNull()!!.message!!.contains("이전 코드"))
        assertEquals(new.code,r.previewInvite(new.code).invite.code)
    }
    @Test fun invalidAndExpiredCodesHaveDistinctMessages() = runTest {
        val r=repo();r.register("guest@example.com",password,true)
        assertTrue(runCatching { r.previewInvite("MISSING") }.exceptionOrNull()!!.message!!.contains("찾을 수"))
        assertTrue(runCatching { r.previewInvite("AIR000") }.exceptionOrNull()!!.message!!.contains("만료"))
    }
    @Test fun familyAndAccountScopesDoNotLeakDrafts() = runTest {
        val r=repo();val first=owner(r);r.logout();r.register("other@example.com",password,true)
        assertNull(r.load().family);val second=r.createFamily()
        assertNotEquals(first.family!!.id,second.family!!.id)
        val c1=FamilyPlayContext(first.family!!.id,first.activeUserId!!,first.family!!.child!!,"보호자",emptySet())
        val c2=c1.copy(userId="another-user")
        assertEquals(c1.recordsName,c2.recordsName);assertNotEquals(c1.sessionName,c2.sessionName)
    }
    @Test fun resetSameResponseForUnknownEmailsAndCooldownSurvivesRestart() = runTest {
        val disk=MemoryIdentityStorage();val r=repo(disk)
        val sent=r.reset("unknown@example.com")
        assertEquals(160_000L,sent.resetAvailableAt)
        assertTrue(runCatching { repo(disk).reset("caregiver@example.com") }.isFailure)
    }
    @Test fun incompleteSetupCannotBypassEntryAndValidEditRestores() {
        val account=LocalAccount("a","a@example.com")
        val family=FamilyProfile("f","우리 가족",listOf(FamilyMember("a","보호자",FamilyRole.OWNER)))
        val data=IdentityData(listOf(account),listOf(family),activeUserId="a")
        assertEquals(IdentityScreen.CHILD,IdentityRules.restore(data,IdentityDraft(screen=IdentityScreen.MAIN)).screen)
        val ready=data.copy(families=listOf(family.copy(child=ChildProfile("아이","2022-01"),step=SetupStep.DONE)))
        val draft=IdentityDraft(screen=IdentityScreen.CHILD,childName="작성 중",editing=true)
        assertEquals(draft,IdentityRules.restore(ready,draft))
    }
    @Test fun realIdentityNeverReturnsMockData() = runTest {
        val r=UnconfiguredIdentityRepository()
        assertTrue(runCatching { r.load() }.isFailure)
        assertTrue(runCatching { r.google() }.isFailure)
        assertTrue(runCatching { r.createFamily() }.isFailure)
    }
}

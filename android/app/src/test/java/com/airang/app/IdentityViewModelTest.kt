@file:OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
package com.airang.app

import androidx.lifecycle.ViewModelStore
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.*
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.Assert.*

class IdentityViewModelTest {
    private val dispatcher=StandardTestDispatcher()
    private val stores=mutableListOf<ViewModelStore>()
    @Before fun setup() { Dispatchers.setMain(dispatcher) }
    @After fun cleanup() { stores.forEach { it.clear() }; Dispatchers.resetMain() }
    private fun model(r: MockIdentityRepository,d: MemoryIdentityDrafts)=IdentityViewModel(r,d).also { vm -> stores+=ViewModelStore().also { it.put("vm",vm) } }
    private fun settle() { dispatcher.scheduler.advanceTimeBy(500);dispatcher.scheduler.runCurrent() }
    private fun signup(vm: IdentityViewModel) {
        vm.go(IdentityScreen.SIGNUP);vm.edit { it.copy(signupEmail="new@example.com",adult=true,terms=true,privacy=true) }
        vm.password("airang-demo-2026");vm.password("airang-demo-2026",true);vm.register();settle()
    }
    @Test fun duplicateSubmitAndFailedRetryPreserveFormAndOnlyCreateOneAccount() {
        val disk=MemoryIdentityStorage();val r=MockIdentityRepository(disk,latencyMs=30);val vm=model(r,MemoryIdentityDrafts());settle()
        vm.go(IdentityScreen.SIGNUP);vm.edit { it.copy(signupEmail="new@example.com",adult=true,terms=true,privacy=true) }
        vm.password("airang-demo-2026");vm.password("airang-demo-2026",true)
        r.failNext=IdentityOperation.AUTH;vm.register();vm.register();settle()
        assertEquals(IdentityScreen.SIGNUP,vm.state.value.screen);assertNotNull(vm.state.value.error)
        assertEquals("airang-demo-2026",vm.state.value.password)
        vm.register();vm.register();settle()
        assertEquals(IdentityScreen.CONNECT,vm.state.value.screen);assertEquals(2,disk.value!!.accounts.size)
        assertEquals("",vm.state.value.password)
    }
    @Test fun processRestorationKeepsNonSecretFormAndDropsPasswords() {
        val disk=MemoryIdentityStorage();val r=MockIdentityRepository(disk,latencyMs=0);val drafts=MemoryIdentityDrafts();val vm=model(r,drafts);settle()
        vm.go(IdentityScreen.SIGNUP);vm.edit { it.copy(signupEmail="draft@example.com",adult=true) };vm.password("secret-password")
        stores.forEach { it.clear() }
        val restored=model(r,drafts);settle()
        assertEquals(IdentityScreen.SIGNUP,restored.state.value.screen)
        assertEquals("draft@example.com",restored.state.value.draft.signupEmail);assertTrue(restored.state.value.draft.adult)
        assertEquals("",restored.state.value.password);assertFalse(restored.state.value.canSubmit)
    }
    @Test fun childDraftSurvivesRestartWithoutAutoSave() {
        val disk=MemoryIdentityStorage();val r=MockIdentityRepository(disk,latencyMs=0);val drafts=MemoryIdentityDrafts();val vm=model(r,drafts);settle()
        signup(vm);vm.createFamily();settle();vm.edit { it.copy(childName="입력 중",birthMonth="2022-") }
        stores.forEach { it.clear() };val next=model(r,drafts);settle()
        assertEquals(IdentityScreen.CHILD,next.state.value.screen);assertEquals("입력 중",next.state.value.draft.childName)
        assertNull(next.state.value.data.family!!.child)
    }
    @Test fun changedCodeClearsPreviewAndPreventsJoiningOldCode() {
        val r=MockIdentityRepository(MemoryIdentityStorage(),latencyMs=0);val vm=model(r,MemoryIdentityDrafts());settle();signup(vm)
        vm.edit { it.copy(inviteCode="AIR240") };vm.previewInvite();settle();assertNotNull(vm.state.value.preview)
        vm.edit { it.copy(inviteCode="AIR000") };assertNull(vm.state.value.preview)
        vm.acceptInvite();settle();assertNull(vm.state.value.data.family)
    }
    @Test fun failedProfileReadBlocksSaveUntilRetry() {
        val r=MockIdentityRepository(MemoryIdentityStorage(),legacyInstallation=true,latencyMs=0);val vm=model(r,MemoryIdentityDrafts());settle()
        r.failNext=IdentityOperation.LOAD;vm.open(IdentityScreen.CHILD);settle()
        assertNotNull(vm.state.value.loadError);assertFalse(vm.state.value.canSubmit)
        vm.edit { it.copy(childName="should not write") };vm.saveChild();settle()
        assertEquals("지우",vm.state.value.data.family!!.child!!.name)
        vm.retry();settle();assertNull(vm.state.value.loadError);assertEquals("지우",vm.state.value.draft.childName)
    }
    @Test fun outOfRangeAgeNeedsConfirmationAndCancelKeepsInput() {
        val r=MockIdentityRepository(MemoryIdentityStorage(),latencyMs=0);val vm=model(r,MemoryIdentityDrafts());settle();signup(vm);vm.createFamily();settle()
        vm.edit { it.copy(childName="아이",birthMonth="2010-01") };vm.saveChild();assertEquals("age",vm.state.value.dialog)
        vm.dialog(null);assertNull(vm.state.value.data.family!!.child);assertEquals("2010-01",vm.state.value.draft.birthMonth)
        vm.saveChild(true);settle();assertEquals(IdentityScreen.SUPPLIES,vm.state.value.screen)
    }
    @Test fun discardEditAsksAndCancelRetainsChanges() {
        val r=MockIdentityRepository(MemoryIdentityStorage(),legacyInstallation=true,latencyMs=0);val vm=model(r,MemoryIdentityDrafts());settle()
        vm.open(IdentityScreen.CHILD);settle();vm.edit { it.copy(childName="변경 중") };vm.back()
        assertEquals("discard",vm.state.value.dialog);vm.dialog(null);assertEquals("변경 중",vm.state.value.draft.childName)
        vm.back(true);assertEquals(IdentityScreen.MAIN,vm.state.value.screen);assertEquals("지우",vm.state.value.data.family!!.child!!.name)
    }
}

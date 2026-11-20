package com.airang.app

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.airang.app.data.*
import com.airang.app.domain.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.YearMonth

data class IdentityState(
    val data: IdentityData = IdentityData(), val draft: IdentityDraft = IdentityDraft(),
    val password: String = "", val confirmation: String = "", val busy: Boolean = false,
    val loading: Boolean = true, val loadError: String? = null, val error: String? = null,
    val errorField: String? = null, val message: String? = null, val dialog: String? = null,
    val preview: InvitePreview? = null, val resetSent: Boolean = false, val now: Long = System.currentTimeMillis()
) {
    val screen get() = draft.screen
    val remainingResetSeconds get() = ((data.resetAvailableAt - now + 999) / 1000).coerceAtLeast(0)
    val invite get() = data.invites.lastOrNull { it.familyId == data.family?.id && !it.revoked }
    val inviteUsable get() = invite?.let { it.expiresAt > now && it.role == draft.inviteRole } == true
    val ready get() = !loading && loadError == null && !busy
    val canSubmit get() = ready && when (screen) {
        IdentityScreen.LOGIN -> IdentityRules.validEmail(draft.loginEmail) && password.isNotEmpty()
        IdentityScreen.SIGNUP -> IdentityRules.validEmail(draft.signupEmail) && IdentityRules.validPassword(password) && password == confirmation && draft.adult && draft.terms && draft.privacy
        IdentityScreen.RESET -> IdentityRules.validEmail(draft.resetEmail) && remainingResetSeconds == 0L
        IdentityScreen.CONNECT -> if (preview == null) draft.inviteCode.isNotBlank() else preview.invite.expiresAt > now
        IdentityScreen.CHILD -> data.canManage && IdentityRules.childError(draft.childName, draft.birthMonth) == null && (!draft.editing || data.family?.child != ChildProfile(draft.childName.trim(), draft.birthMonth, draft.birthDay))
        IdentityScreen.SUPPLIES -> data.canManage && (!draft.editing || data.family?.supplies != draft.supplies)
        IdentityScreen.INVITE -> data.canManage && inviteUsable
        else -> true
    }
}

class IdentityViewModel(
    private val repository: IdentityRepository, private val drafts: IdentityDraftStorage,
    private val now: () -> Long = System::currentTimeMillis, private val today: () -> YearMonth = YearMonth::now
) : ViewModel() {
    private val _state = MutableStateFlow(IdentityState(now = now()))
    val state = _state.asStateFlow()
    private var retryLoad: (() -> Unit)? = null
    init {
        load()
        viewModelScope.launch {
            while (true) {
                delay(1000)
                val s = _state.value
                if (s.screen in setOf(IdentityScreen.RESET, IdentityScreen.INVITE, IdentityScreen.CONNECT)) _state.value = s.copy(now = now())
            }
        }
    }
    private fun set(value: IdentityState, persist: Boolean = true) {
        _state.value = value
        if (persist && !value.loading && value.loadError == null) drafts.write(value.data.activeUserId, value.draft)
    }
    fun edit(transform: (IdentityDraft) -> IdentityDraft) {
        val s = state.value; if (!s.ready) return
        val next = transform(s.draft)
        set(s.copy(draft = next, error = null, errorField = null, preview = if (next.inviteCode != s.draft.inviteCode) null else s.preview))
    }
    fun password(value: String, confirmation: Boolean = false) {
        val s = state.value; if (!s.ready) return
        set(if (confirmation) s.copy(confirmation = value.take(128), error = null, errorField = null) else s.copy(password = value.take(128), error = null, errorField = null), false)
    }
    fun message(value: String?) = set(state.value.copy(message = value), false)
    fun dialog(value: String?) { if (!state.value.busy) set(state.value.copy(dialog = value), false) }
    fun simulate(op: IdentityOperation) {
        (repository as? MockIdentityRepository)?.failNext = op
        set(state.value.copy(dialog = null, message = "다음 요청에서 실패 상태를 확인해요."), false)
    }
    fun load() {
        if (state.value.busy) return
        retryLoad = ::load
        set(state.value.copy(busy = true, loading = true, loadError = null), false)
        viewModelScope.launch {
            try {
                val data = repository.load()
                val draft = IdentityRules.restore(data, drafts.read(data.activeUserId))
                set(IdentityState(data = data, draft = draft, loading = false, now = now(), resetSent = data.resetAvailableAt > now()))
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { set(state.value.copy(busy = false, loading = false, loadError = "가족 정보를 불러오지 못했어요. 기존 데이터는 보존했어요. 다시 시도해주세요."), false) }
        }
    }
    fun retry() { retryLoad?.invoke() ?: load() }
    private fun request(action: suspend () -> IdentityData, after: (IdentityState, IdentityData) -> IdentityState) {
        val s = state.value; if (!s.ready) return
        set(s.copy(busy = true, error = null, errorField = null, message = null), false)
        viewModelScope.launch {
            try {
                val data = action()
                set(after(state.value.copy(busy = false, data = data, now = now()), data))
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { set(state.value.copy(busy = false, error = e.message ?: "다시 시도해주세요.", errorField = (e as? IdentityFailure)?.field), false) }
        }
    }
    fun go(screen: IdentityScreen) {
        val s = state.value; if (!s.ready) return
        if (s.data.account == null && screen !in setOf(IdentityScreen.START, IdentityScreen.LOGIN, IdentityScreen.SIGNUP, IdentityScreen.RESET)) return
        set(s.copy(draft = s.draft.copy(screen = screen), error = null, errorField = null, message = null, dialog = null))
    }
    fun saveProfile(name: String, addressAs: String, district: String, saved: () -> Unit) =
        request({ repository.saveProfile(name, addressAs, district) }) { next, _ -> saved(); next.copy(error = null) }

    fun login() {
        val s = state.value
        request({ repository.login(s.draft.loginEmail, s.password) }, ::authenticated)
    }
    fun register() {
        val s = state.value
        if (s.password != s.confirmation) { set(s.copy(errorField = "confirmation", error = "비밀번호가 일치하지 않아요."), false); return }
        request({ repository.register(s.draft.signupEmail, s.password, s.draft.adult && s.draft.terms && s.draft.privacy) }, ::authenticated)
    }
    private fun authenticated(s: IdentityState, data: IdentityData): IdentityState {
        val d = IdentityRules.restore(data, drafts.read(data.activeUserId))
        return s.copy(draft = d, password = "", confirmation = "", preview = null, dialog = null, resetSent = false)
    }
    fun google() = request({ repository.google() }, ::authenticated)
    fun logout() = request({ repository.logout() }) { s, _ ->
        s.copy(draft = IdentityDraft(), password = "", confirmation = "", preview = null, dialog = null, resetSent = false)
    }
    fun reset() {
        val email = state.value.draft.resetEmail
        request({ repository.reset(email) }) { s, _ -> s.copy(resetSent = true) }
    }
    fun createFamily() = request({ repository.createFamily() }) { s, data ->
        s.copy(draft = s.draft.copy(screen = IdentityRules.entry(data), editing = false, childName = "", birthMonth = "", birthDay = null, supplies = emptySet()), preview = null)
    }
    fun previewInvite() {
        val s = state.value; if (!s.ready) return
        set(s.copy(busy = true, preview = null, error = null, errorField = null), false)
        viewModelScope.launch {
            try { set(state.value.copy(busy = false, preview = repository.previewInvite(s.draft.inviteCode), now = now())) }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) { set(state.value.copy(busy = false, error = e.message, errorField = "code"), false) }
        }
    }
    fun acceptInvite() {
        val s = state.value; val preview = s.preview ?: return
        if (IdentityRules.code(s.draft.inviteCode) != preview.invite.code) return
        request({ repository.acceptInvite(preview.invite.code) }) { next, _ -> next.copy(draft = IdentityDraft(screen = IdentityScreen.MAIN), preview = null) }
    }
    fun saveChild(confirmedAge: Boolean = false) {
        val s = state.value
        val profile = ChildProfile(s.draft.childName.trim(), s.draft.birthMonth, s.draft.birthDay)
        val error = IdentityRules.childError(profile.name, profile.birthMonth, today())
        if (error != null) { set(s.copy(errorField = "child", error = error), false); return }
        if (!confirmedAge && profile.age(today()) !in 2..6) { dialog("age"); return }
        request({ repository.saveChild(profile) }) { next, _ ->
            next.copy(draft = next.draft.copy(screen = if (s.draft.editing) s.draft.returnTo else IdentityScreen.SUPPLIES, editing = false), dialog = null)
        }
    }
    fun saveSupplies(skip: Boolean = false) {
        val s = state.value
        request({ repository.saveSupplies(if (skip) emptySet() else s.draft.supplies) }) { next, data ->
            next.copy(draft = next.draft.copy(screen = if (s.draft.editing) s.draft.returnTo else IdentityScreen.WELCOME, supplies = data.family!!.supplies, editing = false))
        }
    }
    fun finishSetup() = request({ repository.finishSetup() }) { s, _ -> s.copy(draft = s.draft.copy(screen = IdentityScreen.MAIN, editing = false)) }
    fun openInvite() {
        val s = state.value; if (!s.ready || !s.data.canManage) return
        set(s.copy(draft = s.draft.copy(screen = IdentityScreen.INVITE, inviteReturnTo = s.screen, inviteRole = s.invite?.role ?: FamilyRole.PARENT), error = null, errorField = null))
    }
    fun issueInvite() {
        val role = state.value.draft.inviteRole
        request({ repository.issueInvite(role) }) { s, _ -> s.copy(message = "새 코드를 발급했어요. 이전 코드는 사용할 수 없어요.") }
    }
    /** Refresh before editing. A failed read cannot enable save against stale values. */
    fun open(screen: IdentityScreen, returnTo: IdentityScreen = IdentityScreen.MAIN) {
        val previous = state.value
        if (!previous.ready || previous.data.family == null) return
        refresh(screen, returnTo)
    }
    private fun refresh(screen: IdentityScreen, returnTo: IdentityScreen) {
        if (state.value.busy) return
        retryLoad = { refresh(screen, returnTo) }
        set(state.value.copy(busy = true, loading = true, loadError = null), false)
        viewModelScope.launch {
            try {
                val data = repository.load()
                val f = data.family
                if (data.account == null || f == null) {
                    set(IdentityState(data = data, draft = IdentityDraft(screen = IdentityRules.entry(data)), loading = false)); return@launch
                }
                val next = state.value.copy(data = data, busy = false, loading = false, loadError = null, error = null, errorField = null,
                    draft = state.value.draft.copy(screen = screen, returnTo = returnTo, editing = screen in setOf(IdentityScreen.CHILD, IdentityScreen.SUPPLIES),
                        childName = f.child?.name.orEmpty(), birthMonth = f.child?.birthMonth.orEmpty(), birthDay = f.child?.birthDay, supplies = f.supplies), message = null)
                set(next)
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { set(state.value.copy(busy = false, loading = false, loadError = "가족 정보를 불러오지 못했어요. 다시 불러온 뒤 변경할 수 있어요."), false) }
        }
    }
    fun back(discard: Boolean = false) {
        val s = state.value; if (s.busy || s.loading) return
        if (s.loadError != null) { load(); return }
        if (s.dialog != null && !discard) { dialog(null); return }
        val dirty = s.draft.editing && when(s.screen) {
            IdentityScreen.CHILD -> s.data.canManage && s.data.family?.child != ChildProfile(s.draft.childName.trim(), s.draft.birthMonth, s.draft.birthDay)
            IdentityScreen.SUPPLIES -> s.data.canManage && s.data.family?.supplies != s.draft.supplies
            else -> false
        }
        if (dirty && !discard) { dialog("discard"); return }
        val next = when(s.screen) {
            IdentityScreen.START -> return
            IdentityScreen.LOGIN -> IdentityScreen.START
            IdentityScreen.SIGNUP, IdentityScreen.RESET -> IdentityScreen.LOGIN
            IdentityScreen.CONNECT -> { dialog("logout"); return }
            IdentityScreen.CHILD -> if (s.draft.editing) s.draft.returnTo else { dialog("logout"); return }
            IdentityScreen.SUPPLIES -> if (s.draft.editing) s.draft.returnTo else IdentityScreen.CHILD
            IdentityScreen.WELCOME -> IdentityScreen.SUPPLIES
            IdentityScreen.INVITE -> s.draft.inviteReturnTo
            IdentityScreen.FAMILY -> IdentityScreen.MAIN
            IdentityScreen.MAIN -> return
        }
        set(s.copy(draft = s.draft.copy(screen = next, editing = false), dialog = null, error = null, errorField = null))
    }
}

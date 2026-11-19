package com.airang.app.hosted

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

internal data class AccountUi(val signedIn: Boolean = false, val busy: Boolean = false, val needsLoad: Boolean = true,
    val data: AccountData? = null, val error: String? = null, val form: String? = null, val deletion: String? = null)

internal class HostedAccountModel(app: Application) : AndroidViewModel(app) {
    private val vault = SessionVault(app)
    private val api = HostedApi(RenderTransport(), vault)
    private val repository = AccountRepository(app, api)
    private val mutable = MutableStateFlow(AccountUi())
    val state = mutable.asStateFlow()
    private var selected: String? = null
    var invitePreview by androidx.compose.runtime.mutableStateOf<org.json.JSONObject?>(null)
        private set
    private var previewToken: String? = null
    val my = MyServices(api, ::run)
    init { reload() }

    private fun run(action: suspend () -> Unit) {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(busy = true, error = null)
        viewModelScope.launch {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (e is ApiError && e.code == "SESSION_EXPIRED") {
                    selected = null
                    repository.forgetInviteToken()
                    mutable.value = AccountUi(needsLoad = false)
                }
                mutable.value = mutable.value.copy(error = errorText(e))
            } finally { mutable.value = mutable.value.copy(busy = false) }
        }
    }
    var desk: FamilyWorkspace? = null
        private set
    private var deskOrigin: String? = null
    fun openDesk(action: (FamilyWorkspace) -> Unit) {
        if (state.value.busy) return
        val f = desk ?: return
        deskOrigin = state.value.form
        f.screen = "home"
        form("desk")
        action(f)
    }
    private suspend fun read() {
        mutable.value = mutable.value.copy(signedIn = true, needsLoad = true)
        val result = repository.load(selected)
        desk = result.selected?.let { FamilyWorkspace(getApplication(), it, result.me.id, api, my, ::run) {
            if (deskOrigin == "play") openPlay(true) else form(deskOrigin)
        } }
        selected = result.selected?.family?.id
        mutable.value = mutable.value.copy(data = result, needsLoad = false)
    }
    fun reload() = run {
        val receipt = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { vault.deletion() }
        if (receipt != null) mutable.value = AccountUi(needsLoad = false, deletion = receipt.getString("state"))
        else if (api.signedIn()) read() else mutable.value = AccountUi(needsLoad = false)
    }
    fun authenticate(email: String, password: String, name: String?) = run {
        my.clear()
        api.authenticate(email, password, name)
        mutable.value = AccountUi(signedIn = true, busy = true)
        read()
    }
    fun logout() = run {
        api.logout()
        my.clear()
        desk = null
        repository.forgetInviteToken()
        selected = null
        mutable.value = AccountUi(needsLoad = false)
    }
    fun withdraw(password: String) = run {
        val user = checkNotNull(state.value.data).me.id
        val receipt = org.json.JSONObject(api.request("DELETE", "users/me", json("password" to password, "confirm" to true)))
        kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { vault.saveDeletion(receipt) }
        mutable.value = AccountUi(needsLoad = false, deletion = receipt.getString("state"), busy = true)
        desk = null
        storyFlow = null
        playFlow = null
        selected = null
        repository.forgetInviteToken()
        my.clear()
        clearUserFiles(getApplication(), user)
    }
    fun deletionStatus() = run {
        val status = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
            val receipt = checkNotNull(vault.deletion())
            val result = RenderTransport().deletionStatus(receipt.getString("id"), receipt.getString("receipt"))
            receipt.put("state", result.getString("state"))
            vault.saveDeletion(receipt)
            result.getString("state")
        }
        mutable.value = AccountUi(needsLoad = false, deletion = status, busy = true)
    }
    fun finishDeletion() = run {
        check(state.value.deletion != null)
        vault.clear()
        mutable.value = AccountUi(needsLoad = false)
    }
    var storyFlow: HostedStoryFlow? = null
        private set

    fun openStories(voices: Boolean) {
        if (state.value.busy) return
        val data = state.value.data ?: return
        val family = data.selected ?: return
        val flow = HostedStoryFlow(getApplication(), family, data.me.id, StoryServer(api, family.family.id), ::run) {
            form(null)
            storyFlow = null
        }
        storyFlow = flow
        form("stories")
        if (voices) flow.showVoices() else flow.shelf()
    }

    var playFlow: HostedPlayFlow? = null
        private set

    fun openPlay(records: Boolean) {
        if (state.value.busy) return
        val data = state.value.data ?: return
        val family = data.selected ?: return
        val store = HostedPlayDraftStore(getApplication(), data.me.id, family.family.id)
        val flow = HostedPlayFlow(family, HostedPlayRepository(api, family.family.id), store, ::run) {
            form(null)
            playFlow = null
        }
        playFlow = flow
        form("play")
        if (records) flow.records()
    }

    fun form(value: String?) {
        if (!state.value.busy) mutable.value = state.value.copy(form = value, error = null)
    }
    fun select(id: String) = run { selected = id; read() }
    private fun update(returnTo: String? = null, action: suspend (AccountData) -> Unit) = run {
        val data = checkNotNull(state.value.data)
        action(data)
        mutable.value = state.value.copy(form = returnTo)
        read()
    }
    fun family(name: String) = update { selected = repository.createFamily(it.me.id, name) }
    fun previewInvite(token: String) = run { invitePreview = null; previewToken = null; val result = repository.preview(token); invitePreview = result; previewToken = token.trim() }
    fun clearInvitePreview() { invitePreview = null; previewToken = null }
    fun acceptPreview() = update { selected = repository.join(checkNotNull(previewToken)); clearInvitePreview() }
    fun join(token: String) = update { selected = repository.join(token) }
    fun invite(role: String = "member") = update("family") { repository.invite(it.me.id, it.selected!!.family.id, role) }
    fun revoke() = update("family") { val f = it.selected!!; repository.revoke(it.me.id, f.family.id, f.invite!!.id) }
    fun member(id: String, owner: Boolean?) = update { repository.member(it.selected!!.family.id, id, owner) }
    fun child(id: String?, name: String, date: String) = update { repository.child(it.me.id, it.selected!!.family.id, id, name, date) }
    fun supply(id: String?, name: String, available: Boolean) = update { repository.supply(it.me.id, it.selected!!.family.id, id, name, available) }
    fun removeChild(id: String) = update { repository.removeChild(it.selected!!.family.id, id) }
    fun removeSupply(id: String) = update { repository.removeSupply(it.selected!!.family.id, id) }
    fun profile(name: String) = update { repository.profile(name) }
    fun profile(name: String, addressAs: String, neighborhood: String) = update("my") { repository.profile(name,addressAs,neighborhood) }
    fun settings(settings: Settings) = update { repository.settings(settings) }
}

private fun errorText(e: Exception): String {
    if (e is java.io.IOException) return "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해주세요."
    if (e !is ApiError) return "데이터를 불러오거나 저장하지 못했어요. 다시 시도해주세요."
    return when (e.code) {
        "TRANSFER_FAMILY_OWNERSHIP" -> "다른 가족 구성원을 관리자로 지정한 후 탈퇴해주세요."
        "INVALID_CREDENTIALS" -> "이메일과 비밀번호를 확인해주세요."
        "EMAIL_EXISTS" -> "이미 가입한 이메일이에요. 로그인해주세요."
        "SESSION_EXPIRED" -> "세션이 만료됐어요. 다시 로그인해주세요."
        "OWN_REVIEW_HELPFUL", "OWN_REVIEW_REPORT" -> "다른 보호자의 후기에만 반응하거나 신고할 수 있어요."
        "PUBLIC_SHARING_DISABLED" -> "공개 후기를 준비 중이에요. 가족 기록은 계속 이용할 수 있어요."
        "REVIEW_ALREADY_EXISTS" -> "이미 후기가 있어요. 내 후기 관리에서 확인해주세요."
        "DELETION_NOT_FOUND" -> "삭제 접수증을 확인할 수 없어요. 접수일로부터 30일 동안 조회할 수 있어요."
        "REVIEW_VERSION_OR_STATE", "VERSION_CONFLICT" -> "다른 변경이 먼저 저장됐어요. 최신 내용을 확인한 뒤 다시 시도해주세요."
        "READ_TOO_SHORT" -> "함께 읽은 시간이 1초 이상일 때 완독 기록을 저장할 수 있어요."
        "VOICE_EXISTS" -> "이미 등록된 내 목소리가 있어요. 목록을 새로고침해주세요."
        "RETRY_LIMIT" -> "이번 작업의 재시도 횟수를 모두 사용했어요."
        "STORY_CHANGED" -> "동화 본문이 바뀌었어요. 새 읽기를 시작해주세요."
        "READY_CAST_VOICES_REQUIRED", "VOICE_NOT_READY", "CASTING_INCOMPLETE" -> "모든 배역에 등록이 완료된 가족 목소리를 배정해주세요."
        "AI_DISABLED", "AI_UNAVAILABLE" -> "음성 생성 서비스를 사용할 수 없어요. 직접 읽기와 문장 녹음을 이용해주세요."
        "CONTENT_NOT_FOUND" -> "게시된 놀이를 찾을 수 없어요. 다시 추천받아 주세요."
        "RECOMMENDATION_NOT_FOUND" -> "선택한 아이 정보를 확인한 뒤 다시 시도해주세요."
        "ACTIVITY_NOT_FOUND" -> "활동 기록을 찾을 수 없어요. 목록을 새로고침해주세요."
        "LAST_OWNER" -> "다른 관리자를 지정한 뒤 변경해주세요."
        "INVITE_EXPIRED", "INVITE_USED" -> "사용할 수 없는 초대예요. 새 초대를 요청해주세요."
        "INVITE_ALREADY_CREATED" -> "이전 발급 요청이 처리됐어요. 토큰을 받지 못했다면 새 초대를 발급해주세요."
        else -> when (e.status) {
            400 -> "입력 형식을 확인해주세요."
            403 -> "이 작업을 할 권한이 없어요."
            404 -> "가족 정보나 초대가 유효한지 확인해주세요."
            409 -> "이미 등록됐거나 변경된 항목이에요. 정보를 다시 확인해주세요."
            429 -> "요청이 많아요. 잠시 뒤 다시 시도해주세요."
            else -> "서버에서 요청을 처리하지 못했어요. 다시 시도해주세요."
        }
    }
}

package com.airang.app.hosted

import android.app.Activity
import android.app.Application
import com.airang.app.data.ActivityType
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

internal fun org.json.JSONObject.browserGoogleEnabled() = optBoolean("googleBrowserEnabled", optBoolean("googleEnabled"))

internal data class AccountUi(val signedIn: Boolean = false, val busy: Boolean = false, val needsLoad: Boolean = true,
    val data: AccountData? = null, val error: String? = null, val form: String? = null, val deletion: String? = null,val options:org.json.JSONObject?=null,val message:String?=null,
    val googleBusy: Boolean = false, val googleError: String? = null, val googleWaiting: Boolean = false, val resetAllowedAt: Long = 0,
    val inviteRevision: Int = 0, val familyInput: String = "", val invitePreview: org.json.JSONObject? = null)

internal class HostedAccountModel(
    app: Application,
    private val vault: SessionVault,
    private val api: HostedApi,
    private val openGoogleBrowser: (Activity, String) -> Unit,
) : AndroidViewModel(app) {
    private constructor(app: Application, vault: SessionVault) :
        this(app, vault, HostedApi(RenderTransport(), vault), ::launchGoogleBrowser)
    constructor(app: Application) : this(app, SessionVault(app))

    private val browserLogin = GoogleBrowserLogin(app, api)
    private val repository = AccountRepository(app, api)
    private val mutable = MutableStateFlow(AccountUi())
    val state = mutable.asStateFlow()
    private var selected: String? = null
    var consentHistory by androidx.compose.runtime.mutableStateOf<List<org.json.JSONObject>?>(null)
        private set
    var favoriteTab by androidx.compose.runtime.mutableStateOf(ActivityType.PLAY)
    val my = MyServices(api, ::run)
    var loadingOptions by androidx.compose.runtime.mutableStateOf(false)
        private set
    private var backgroundOptions: Job? = null
    private var displayedSession: String? = null
    private var accountAction: Job? = null
    // Declared before init: the first load starts there and already uses these.
    private var actionScope: ActionScope? = null
    private var actionStartedAt = 0L
    /** How long a load must have run before back or a tab may drop it. Shorter presses are stray second taps. */
    private val interruptAfterMillis = 700L
    /** True while the running action has only read, so leaving the screen may drop it. */
    var readOnlyAction by androidx.compose.runtime.mutableStateOf(false)
        private set

    init {
        viewModelScope.launch(Dispatchers.IO) { DraftPhotoGrants.reconcile(app) }
        viewModelScope.launch {
            api.expiredSession.collect { id ->
                if (id != null && id == displayedSession && state.value.signedIn) {
                    val previous = accountAction
                    accountAction = null
                    actionScope = null
                    readOnlyAction = false
                    previous?.cancel()
                    leaveAccount()
                    mutable.value = state.value.copy(busy = false, error = errorText(ApiError(401, "SESSION_EXPIRED")))
                }
            }
        }
        reload()
    }

    private fun run(action: suspend () -> Unit) {
        if (mutable.value.busy) return
        mutable.value = mutable.value.copy(busy = true, error = null, googleError = null)
        val scope = ActionScope { readOnlyAction = false }
        val job = viewModelScope.launch(scope, start = CoroutineStart.LAZY) {
            try { action() }
            catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                if (accountAction !== coroutineContext.job) return@launch
                if(e is ApiError && e.code=="POLICY_CONSENT_REQUIRED" && !state.value.signedIn) mutable.value=state.value.copy(form="signup")
                if (e is ApiError && e.code == "SESSION_EXPIRED") {
                    leaveAccount()
                }
                val message = errorText(e)
                mutable.value = mutable.value.copy(error = message,
                    googleError = message.takeIf { mutable.value.googleBusy })
            } finally {
                if (accountAction === coroutineContext.job) {
                    accountAction = null
                    actionScope = null
                    readOnlyAction = false
                    mutable.value = mutable.value.copy(busy = false, googleBusy = false)
                }
            }
        }
        accountAction = job
        actionScope = scope
        actionStartedAt = android.os.SystemClock.elapsedRealtime()
        readOnlyAction = true
        job.start()
    }

    /**
     * Drops the running action when it has not changed anything yet, so back and the tabs keep working
     * while a slow read is in flight. A change that was already sent is never interrupted.
     */
    fun interruptRead(): Boolean {
        val job = accountAction ?: return false
        // A second tap that lands on the next screen right after the first is not a wish to leave.
        // Only a load that has visibly kept the person waiting can be dropped.
        if (android.os.SystemClock.elapsedRealtime() - actionStartedAt < interruptAfterMillis) return false
        if (actionScope?.drop() != true) return false
        accountAction = null
        actionScope = null
        readOnlyAction = false
        job.cancel()
        mutable.value = state.value.copy(busy = false, googleBusy = false)
        return true
    }
    var desk: FamilyWorkspace? = null
        private set
    private var deskOrigin: String? = null
    var editingPlayRecord = false
        private set

    fun editPlayRecord(id: String) {
        openDesk { family ->
            editingPlayRecord = true
            family.detail(id, edit = true)
        }
    }

    fun openStoryRecord(id: String) = run {
        val workspace = checkNotNull(desk)
        workspace.loadDetail(id)
        editingPlayRecord = false
        deskOrigin = "stories"
        mutable.value = state.value.copy(form = "desk")
    }

    fun returnFromRecordEditor() {
        val row = desk?.record ?: return
        playFlow?.updateRecord(serverActivity(row))
        editingPlayRecord = false
        form("play")
    }
    fun openDesk(action: (FamilyWorkspace) -> Unit) {
        if (state.value.busy && !interruptRead()) return
        val f = desk ?: return
        editingPlayRecord = false
        deskOrigin = state.value.form
        f.screen = "home"
        form("desk")
        action(f)
    }
    private suspend fun read() {
        val sessionId = api.sessionId() ?: throw ApiError(401, "SESSION_EXPIRED")
        displayedSession = sessionId
        mutable.value = mutable.value.copy(signedIn = true, needsLoad = true)
        val result = repository.load(selected)
        repository.rememberSessionUser(sessionId, result.me.id)
        desk = result.selected?.let { FamilyWorkspace(getApplication(), it, result.me.id, api, my, ::run) {
            if (deskOrigin == "play") openPlay(records = true, recordKind = playFlow?.kind) else form(deskOrigin)
        } }
        selected = result.selected?.family?.id
        mutable.value = mutable.value.copy(data = result, needsLoad = false)
    }
    private suspend fun loadOptions() {
        val options = org.json.JSONObject(api.publicRequest("GET", "auth/options"))
        mutable.value = state.value.copy(options = options)
    }

    fun reload() = run {
        val receipt = withContext(Dispatchers.IO) { vault.deletion() }
        when {
            receipt != null -> mutable.value = AccountUi(needsLoad = false, deletion = receipt.getString("state"), options = state.value.options)
            api.signedIn() -> {
                refreshOptions()
                read()
            }
            else -> {
                mutable.value = AccountUi(needsLoad = false, busy = true, options = state.value.options)
                refreshOptions()
            }
        }
    }

    fun refreshOptions() {
        if (backgroundOptions?.isActive == true) return
        loadingOptions = true
        backgroundOptions = viewModelScope.launch {
            try { loadOptions() }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Existing email login and saved sessions remain available. */ }
            finally { loadingOptions = false }
        }
    }

    fun authenticate(email: String, password: String, name: String?,consents:org.json.JSONArray?=null) = run {
        discardGoogleAttempt()
        my.clear()
        try {
            api.authenticate(email, password, name, consents)
        } catch (e: ApiError) {
            if (name != null && e.code == "POLICY_CONSENT_REQUIRED") {
                val options = org.json.JSONObject(api.publicRequest("GET", "auth/options"))
                mutable.value = state.value.copy(options = options)
            }
            throw e
        }
        mutable.value = AccountUi(signedIn = true, busy = true,options=state.value.options)
        read()
    }
    private suspend fun leaveAccount(sessionId: String? = displayedSession) {
        val user = repository.forgetSessionUser(sessionId) ?: state.value.data?.me?.id?.takeIf { displayedSession == sessionId }
        displayedSession = null
        my.clear()
        desk = null
        storyFlow = null
        playFlow = null
        consentHistory = null
        discardGoogleAttempt()
        selected = null
        mutable.value = AccountUi(needsLoad = false, busy = true, options = state.value.options)
        if (user != null) withContext(Dispatchers.IO) {
            StoryCaptureStore.clearUser(getApplication(), user)
            clearPendingVoiceUploads(getApplication(), user)
        }
    }

    fun logout() = run {
        val detached = api.detachSession()
        leaveAccount(detached?.sessionId ?: displayedSession)
        if (detached != null) viewModelScope.launch {
            try { api.revokeDetached(detached) }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                val current = state.value
                if (!current.signedIn && current.form == null && !current.busy) {
                    mutable.value = current.copy(message = "이 기기에서 로그아웃했어요. 연결 문제로 서버의 세션 종료는 확인하지 못했어요.")
                }
            }
        }
    }
    fun withdraw(password: String) = run { finishWithdrawal(json("password" to password,"confirm" to true)) }
    private suspend fun finishWithdrawal(credentials:org.json.JSONObject) {
        val user = checkNotNull(state.value.data).me.id
        val receipt = org.json.JSONObject(api.request("DELETE", "users/me", credentials))
        withContext(Dispatchers.IO) { vault.saveDeletion(receipt) }
        repository.forgetSessionUser(displayedSession)
        displayedSession = null
        mutable.value = AccountUi(needsLoad = false, deletion = receipt.getString("state"), busy = true, options = state.value.options)
        desk = null
        storyFlow = null
        playFlow = null
        selected = null
        my.clear()
        clearUserFiles(getApplication(), user)
    }
    private var activeGoogleState: String? = null
    // Reauthorizing an account change requires the same live UI that the user confirmed.
    private var googleLinkPassword: String? = null
    private var pendingGoogleSignup: BrowserProof? = null
    /** The Google page of the attempt that still waits for its answer, and when it was opened. */
    private var googlePage: String? = null
    private var googlePageAt = 0L
    /** The server keeps an attempt for ten minutes. Past this, showing the page again could not be finished in time. */
    private val googlePageMillis = 8 * 60_000L

    private fun discardGoogleAttempt() {
        val previous = activeGoogleState
        activeGoogleState = null
        googleLinkPassword = null
        pendingGoogleSignup = null
        googlePage = null
        if (state.value.googleWaiting) mutable.value = state.value.copy(googleWaiting = false)
        if (previous != null) viewModelScope.launch { browserLogin.clear(previous) }
    }

    private fun restartGoogle() {
        discardGoogleAttempt()
        val feedback = errorText(ApiError(401, "GOOGLE_RESTART_REQUIRED"))
        mutable.value = state.value.copy(error = feedback, googleError = feedback)
    }

    /**
     * The app is in front again. Coming back through the app icon closes the Google page without an answer,
     * and so does closing the page by hand. Say that the sign-in is unfinished instead of standing there in silence.
     */
    fun appShown() {
        if (googlePage == null || activeGoogleState == null || state.value.busy) return
        if (android.os.SystemClock.elapsedRealtime() - googlePageAt >= googlePageMillis) restartGoogle()
        else if (!state.value.googleWaiting) mutable.value = state.value.copy(googleWaiting = true)
    }

    /** Shows the Google page of the same attempt again. Its state and PKCE values stay as they were issued. */
    fun reopenGoogle(activity: Activity) {
        val page = googlePage ?: return
        if (state.value.busy) return
        if (android.os.SystemClock.elapsedRealtime() - googlePageAt >= googlePageMillis) return restartGoogle()
        mutable.value = state.value.copy(googleWaiting = false, error = null, googleError = null, message = null)
        try { openGoogleBrowser(activity, page) }
        catch (e: Exception) {
            discardGoogleAttempt()
            val feedback = errorText(e)
            mutable.value = state.value.copy(error = feedback, googleError = feedback)
        }
    }

    fun cancelGoogle() {
        if (state.value.busy || !state.value.googleWaiting) return
        discardGoogleAttempt()
        mutable.value = state.value.copy(error = null, googleError = null, message = errorText(ApiError(400, "GOOGLE_CANCELLED")))
    }

    fun google(activity: Activity, purpose: String = "login", password: String = "") {
        if (state.value.busy) return
        discardGoogleAttempt()
        mutable.value = state.value.copy(googleBusy = true, message = null)
        run {
            val options = state.value.options ?: org.json.JSONObject(api.publicRequest("GET", "auth/options"))
            if (!options.browserGoogleEnabled()) throw ApiError(503, "GOOGLE_NOT_CONFIGURED")
            val session = api.sessionId()
            if ((purpose == "login") != (session == null)) throw ApiError(400, "GOOGLE_RESTART_REQUIRED")
            val launch = try { browserLogin.start(purpose, session) }
            catch (e: ApiError) {
                if (e.status in setOf(404, 405)) throw ApiError(e.status, "GOOGLE_BROWSER_API_UNAVAILABLE")
                throw e
            }
            activeGoogleState = launch.state
            googleLinkPassword = password.takeIf { purpose == "link" }
            googlePage = launch.authorizationUrl
            googlePageAt = android.os.SystemClock.elapsedRealtime()
            try { openGoogleBrowser(activity, launch.authorizationUrl) }
            catch (e: Exception) {
                discardGoogleAttempt()
                throw e
            }
        }
    }

    fun onGoogleBrowserReturn(result: GoogleBrowserReturn) {
        // The answer is here: the page has done its work, so there is nothing left to show again or to wait for.
        if (result.state == activeGoogleState) {
            googlePage = null
            if (state.value.googleWaiting) mutable.value = state.value.copy(googleWaiting = false)
        }
        viewModelScope.launch {
            // A verified link can start a fresh process while reload() is still restoring its session.
            while (true) {
                accountAction?.join()
                if (pendingGoogleSignup?.state == result.state) return@launch
                val proof = try { browserLogin.proof(result) }
                catch (e: CancellationException) { throw e }
                catch (e: Exception) {
                    if (activeGoogleState == result.state) discardGoogleAttempt()
                    val feedback = errorText(e)
                    mutable.value = state.value.copy(error = feedback, googleError = feedback)
                    return@launch
                } ?: return@launch
                // A different sign-in or account action may have started while the verifier was read.
                if (state.value.busy) continue
                if (proof.purpose == "login" && (state.value.signedIn || state.value.form != null || state.value.deletion != null)) {
                    browserLogin.clear(proof.state)
                    return@launch
                }
                mutable.value = state.value.copy(googleBusy = true, message = null)
                this@HostedAccountModel.run { exchangeGoogleProof(proof) }
                return@launch
            }
        }
    }

    fun completeGoogleSignup(consents: org.json.JSONArray) {
        val previous = pendingGoogleSignup ?: return
        if (state.value.busy) return
        mutable.value = state.value.copy(googleBusy = true)
        run {
            pendingGoogleSignup = null
            mutable.value = state.value.copy(form = null)
            val proof = browserLogin.proof(GoogleBrowserReturn(previous.state, previous.code, null))
                ?: throw ApiError(400, "GOOGLE_RESTART_REQUIRED")
            exchangeGoogleProof(proof, consents)
        }
    }

    private suspend fun exchangeGoogleProof(proof: BrowserProof, consents: org.json.JSONArray? = null) {
        val body = json("code" to proof.code, "codeVerifier" to proof.verifier)
        if (consents != null) body.put("consents", consents)
        try {
            if (proof.purpose == "login") {
                try { api.exchangeGoogleLogin(body) }
                catch (e: ApiError) {
                    if (e.code != "POLICY_CONSENT_REQUIRED") throw e
                    val options = org.json.JSONObject(api.publicRequest("GET", "auth/options"))
                    activeGoogleState = proof.state
                    pendingGoogleSignup = proof
                    mutable.value = state.value.copy(options = options, form = "googleConsent",
                        message = "가입에 필요한 동의를 확인해주세요.")
                    return
                }
                my.clear()
                mutable.value = AccountUi(signedIn = true, busy = true, options = state.value.options)
                read()
            } else {
                val expectedForm = if (proof.purpose == "link") "profile" else "withdraw"
                if (activeGoogleState != proof.state || state.value.form != expectedForm || proof.sessionId != api.sessionId())
                    throw ApiError(400, "GOOGLE_RESTART_REQUIRED")
                val exchange = org.json.JSONObject(api.request("POST", "auth/google/browser/exchange", body))
                val authorization = json("googleReauthToken" to exchange.getString("reauthToken"))
                when (proof.purpose) {
                    "link" -> {
                        val password = googleLinkPassword ?: throw ApiError(400, "GOOGLE_RESTART_REQUIRED")
                        api.request("POST", "users/me/google", authorization.put("password", password))
                        read()
                    }
                    "delete" -> finishWithdrawal(authorization.put("confirm", true))
                }
            }
        } finally {
            if (pendingGoogleSignup?.state != proof.state) {
                browserLogin.clear(proof.state)
                if (activeGoogleState == proof.state) {
                    activeGoogleState = null
                    googleLinkPassword = null
                }
            }
        }
    }
    fun requestReset(email: String) = run {
        if (System.currentTimeMillis() < state.value.resetAllowedAt) return@run
        mutable.value = state.value.copy(message = null)
        try {
            val result = org.json.JSONObject(api.publicRequest("POST", "auth/password-reset/requests", json("email" to email.trim())))
            mutable.value = state.value.copy(message = result.getString("message"), resetAllowedAt = System.currentTimeMillis() + 60_000)
        } catch (e: ApiError) {
            if (e.status == 429) {
                val seconds = (e.retryAfterSeconds ?: 60).coerceAtMost(Int.MAX_VALUE.toLong())
                mutable.value = state.value.copy(resetAllowedAt = System.currentTimeMillis() + seconds * 1000)
            }
            throw e
        }
    }
    fun policies() = run {
        val previous = state.value.options
        backgroundOptions?.join()
        if (state.value.options === previous) loadOptions()
        consentHistory = org.json.JSONObject(api.request("GET", "users/me/consents")).getJSONArray("items").rows()
        mutable.value = state.value.copy(form = "consents")
    }

    fun retryConsentOptions() = run { loadOptions() }

    fun saveConsents(consents: org.json.JSONArray) = run {
        try {
            val response = api.request("POST", "users/me/consents", org.json.JSONObject().put("consents", consents))
            consentHistory = org.json.JSONObject(response).getJSONArray("items").rows()
            mutable.value = state.value.copy(message = "동의 내역을 저장했습니다.")
        } catch (e: ApiError) {
            if (e.code == "POLICY_CONSENT_REQUIRED") {
                mutable.value = state.value.copy(options = null, message = null)
                loadOptions()
            }
            throw e
        }
    }

    fun deletionStatus() = run {
        val status = withContext(Dispatchers.IO) {
            val receipt = checkNotNull(vault.deletion())
            val result = RenderTransport().deletionStatus(receipt.getString("id"), receipt.getString("receipt"))
            receipt.put("state", result.getString("state"))
            vault.saveDeletion(receipt)
            result.getString("state")
        }
        mutable.value = AccountUi(needsLoad = false, deletion = status, busy = true, options = state.value.options)
    }
    fun finishDeletion() = run {
        check(state.value.deletion != null)
        vault.clear()
        mutable.value = AccountUi(needsLoad = false, options = state.value.options)
        // An app opened straight onto the receipt never asked how sign-in works. Ask now, or the first
        // screen would claim the answer could not be loaded.
        if (state.value.options == null) refreshOptions()
    }
    var storyFlow: HostedStoryFlow? = null
        private set

    fun openStories(voices: Boolean, favoriteId: String? = null) {
        if (state.value.busy && !interruptRead()) return
        val data = state.value.data ?: return
        val family = data.selected ?: return
        val origin = state.value.form.takeIf { it in setOf("together", "my", "favorites") }
        val flow = HostedStoryFlow(getApplication(), family, data.me.id, StoryServer(api, family.family.id), ::run) {
            form(origin)
            storyFlow = null
        }
        flow.background = { work -> viewModelScope.launch { work() } }
        storyFlow = flow
        form("stories")
        if (favoriteId != null) flow.open(favoriteId, fromFavorite = true) else if (voices) flow.showVoices() else flow.shelf()
    }

    var playFlow: HostedPlayFlow? = null
        private set

    fun openPlay(records: Boolean, favoriteId: String? = null, recordKind: String? = null) {
        if (state.value.busy && !interruptRead()) return
        val data = state.value.data ?: return
        val family = data.selected ?: return
        val store = HostedPlayDraftStore(getApplication(), data.me.id, family.family.id)
        val origin = state.value.form.takeIf { it in setOf("together", "my", "favorites") }
        val flow = HostedPlayFlow(family, HostedPlayRepository(api, family.family.id), store, ::run) {
            form(origin)
            playFlow = null
        }
        playFlow = flow
        form("play")
        if (favoriteId != null) flow.detail(favoriteId, fromFavorite = true) else if (records) flow.records(recordKind)
    }

    fun clearPlayError() {
        if (state.value.error != null) mutable.value = state.value.copy(error = null)
    }

    private var householdOrigin: String? = null
    private var editorOrigin: String? = null
    private var profileOrigin = "my"

    fun backFromAccount() {
        val current = state.value.form.orEmpty()
        form(when {
            current == "profile" -> profileOrigin
            current == "household" -> householdOrigin
            current == "consents" || current == "withdraw" -> "settings"
            current.startsWith("child/") || current.startsWith("supply/") -> editorOrigin
            else -> null
        })
    }

    fun form(value: String?) {
        if (state.value.busy && !interruptRead()) return
        val origin = state.value.form
        if (origin == "desk" && value != "desk") desk?.outings?.leaveResults()
        if (value == "household" && origin in listOf(null, "my", "together")) householdOrigin = origin
        if (value == "profile") profileOrigin = if (origin == "settings") "settings" else "my"
        if (value?.startsWith("child/") == true || value?.startsWith("supply/") == true) editorOrigin = origin
        discardGoogleAttempt()
        val data = state.value.data
        val selectedFamily = data?.selected
        val leavingInvite = origin == "invite" && value != "invite" && selectedFamily?.invite != null
        mutable.value = state.value.copy(form = value, error = null, googleError = null, message = null,
            data = if (leavingInvite) data?.copy(selected = selectedFamily?.copy(invite = null)) else data,
            familyInput = "", invitePreview = null)
    }
    fun select(id: String) = run { selected = id; read() }
    private fun update(returnTo: String? = null, action: suspend (AccountData) -> Unit) = run {
        val data = checkNotNull(state.value.data)
        action(data)
        mutable.value = state.value.copy(form = returnTo, familyInput = "", invitePreview = null)
        read()
    }
    fun family(name: String) = update("setupChild") { selected = repository.createFamily(it.me.id, name) }
    fun editFamilyInput(value: String) {
        val current = state.value
        if (!current.busy) mutable.value = current.copy(
            familyInput = if (current.form == "join") inviteTokenFrom(value) else value.take(80), invitePreview = null)
    }

    fun previewInvite() = run {
        val token = state.value.familyInput.trim()
        mutable.value = state.value.copy(invitePreview = null)
        val result = repository.preview(token)
        mutable.value = state.value.copy(invitePreview = result)
    }

    fun acceptPreview() {
        val current = state.value
        if (current.form == "join" && current.invitePreview != null) {
            update { selected = repository.join(current.familyInput.trim()) }
        }
    }
    fun join(token: String) = update { selected = repository.join(token) }
    suspend fun invitePage(familyId: String, cursor: String?) = repository.invites(familyId, cursor)
    suspend fun inviteStatus(familyId: String, inviteId: String) = repository.inviteStatus(familyId, inviteId)

    private fun showIssuedInvite(invite: IssuedInvite?) {
        val ui = state.value
        val data = ui.data ?: return
        val family = data.selected ?: return
        mutable.value = ui.copy(form = "invite", data = data.copy(selected = family.copy(invite = invite)))
    }

    fun invite(role: String = "member", replaceId: String? = null) = run {
        val data = checkNotNull(state.value.data)
        val family = checkNotNull(data.selected).family
        check(family.owner)
        try {
            if (replaceId != null && repository.inviteStatus(family.id, replaceId).state == "active") {
                repository.revoke(family.id, replaceId)
                if (state.value.data?.selected?.invite?.id == replaceId) showIssuedInvite(null)
            }
            showIssuedInvite(repository.invite(data.me.id, family.id, role))
        } finally {
            mutable.value = state.value.copy(inviteRevision = state.value.inviteRevision + 1)
        }
    }

    fun revoke(id: String) = run {
        val details = checkNotNull(state.value.data?.selected)
        check(details.family.owner)
        try {
            repository.revoke(details.family.id, id)
            if (details.invite?.id == id) showIssuedInvite(null)
        } finally {
            mutable.value = state.value.copy(inviteRevision = state.value.inviteRevision + 1)
        }
    }
    // A change made on a management screen returns to the screen it was opened from, never to home.
    fun member(id: String, owner: Boolean?) = update("family") { repository.member(it.selected!!.family.id, id, owner) }
    /** A member who is not an administrator leaves on their own. Goes home, where another family or none is shown. */
    fun leaveFamily() = update {
        repository.member(it.selected!!.family.id, it.me.id, null)
        selected = null
    }
    fun child(id: String?, name: String, date: String, setup: Boolean = false) = update(if (setup) "setupSupplies" else editorOrigin) { repository.child(it.me.id, it.selected!!.family.id, id, name, date) }
    fun setupSupplies(names: List<String>) = update("setupWelcome") { account ->
        val id = checkNotNull(account.selected).family.id
        // Reload before each attempt so retrying after a partial save reuses existing items.
        val current = checkNotNull(repository.load(id).selected).supplies.associateBy { it.name }
        for (name in com.airang.app.domain.IdentityRules.supplies) {
            val item = current[name]
            val available = name in names
            if ((item?.available ?: false) != available) {
                repository.supply(account.me.id, id, item?.id, name, available)
            }
        }
    }
    fun supply(id: String?, name: String, available: Boolean) = update(editorOrigin) { repository.supply(it.me.id, it.selected!!.family.id, id, name, available) }
    fun removeChild(id: String) = update(editorOrigin) { repository.removeChild(it.selected!!.family.id, id) }
    fun removeSupply(id: String) = update(editorOrigin) { repository.removeSupply(it.selected!!.family.id, id) }
    fun profile(name: String) = update { repository.profile(name) }
    fun profile(name: String, addressAs: String, neighborhood: String) = update(profileOrigin) { repository.profile(name,addressAs,neighborhood) }
    fun settings(settings: Settings) = update("settings") { repository.settings(settings) }
}

private const val connectionError = "서버에 연결하지 못했어요. 잠시 뒤 다시 시도해주세요."

/** Only a failed connection is announced as one. A refusal from the server gets a neutral heading. */
internal fun errorTitle(message: String) = if (message == connectionError) "잠시 연결이 어려워요" else "불러오지 못했어요"

internal fun errorText(e: Exception): String {
    if (e is PhotoAttachmentError) return e.feedback
    if (e is java.io.IOException) return connectionError
    if (e !is ApiError) return "데이터를 불러오거나 저장하지 못했어요. 다시 시도해주세요."
    return when (e.code) {
        "MEDIA_QUOTA" -> "가족 저장 공간이 가득 찼어요. 쓰지 않는 사진이나 녹음을 지운 뒤 다시 시도해주세요."
        "MULTIPLE_CHILDREN_UNSUPPORTED" -> "여러 아이가 함께하는 기능을 서버에서 준비 중이에요. 나중에 다시 시도해주세요."
        "ACTIVITY_BEFORE_BIRTH" -> "아이가 태어나기 전 날짜예요. 활동 날짜를 다시 선택해주세요."
        "INVALID_ACTIVITY_TIME" -> "활동 날짜를 확인해주세요. 아직 오지 않은 날짜는 기록할 수 없어요."
        "INVALID_BIRTH_DATE" -> "생년월일을 확인해주세요. 오늘 이후의 날짜는 선택할 수 없어요."
        "MEDIA_NOT_FOUND", "MEDIA_UNAVAILABLE" -> "파일을 찾을 수 없어요. 이미 삭제됐을 수 있어요."
        "VOICE_NOT_FOUND" -> "목소리 등록을 찾을 수 없어요. 목소리 목록을 새로고침해주세요."
        "STORY_NOT_FOUND", "STORY_RESOURCE_NOT_FOUND", "STORY_UNAVAILABLE" -> "이 동화를 열 수 없어요. 책장을 새로고침해주세요."
        "STORY_JOB_NOT_FOUND" -> "음성 작업을 찾을 수 없어요. 가족 목소리 동화를 다시 준비해 주세요."
        "STORY_JOB_INVALIDATED" -> "이 음성 작업은 더 쓸 수 없어요. 가족 목소리 동화를 다시 준비해 주세요."
        "SESSION_COMPLETED" -> "이미 완독으로 저장한 읽기예요. 새로 읽으려면 처음부터 시작해주세요."
        "FAMILY_NOT_FOUND" -> "가족이나 초대를 찾을 수 없어요. 초대 토큰이 맞는지, 가족 구성원인지 확인해주세요."
        "CHILD_NOT_FOUND" -> "아이 프로필을 찾을 수 없어요. 가족 정보를 새로고침해주세요."
        "FAMILY_MEMBER_LIMIT" -> "가족 구성원이 가득 찼어요. 더 초대하려면 기존 구성원을 정리해주세요."
        "CHILD_LIMIT" -> "아이 프로필을 더 만들 수 없어요."
        "SUPPLY_LIMIT" -> "준비물을 더 추가할 수 없어요. 쓰지 않는 준비물을 지워주세요."
        "SUPPLY_EXISTS" -> "같은 이름의 준비물이 이미 있어요."
        "OWNER_REQUIRED" -> "가족 관리자만 할 수 있는 작업이에요."
        // The server checks a public review for personal details. Say what to take out, not "check the format".
        "PUBLIC_TEXT_PRIVACY" -> "아이·가족 이름, 나이(예: 5살), 연락처·링크·날짜는 빼고, 동네는 ‘상도동’처럼 구·동·읍·면·군 이름만 적어주세요."
        "PUBLIC_REVIEW_QUOTA" -> "공개 후기를 더 만들 수 없어요. 쓰지 않는 후기를 정리한 뒤 다시 시도해주세요."
        "PUBLIC_MEDIA_QUOTA" -> "공개 후기에 넣을 수 있는 사진 수를 넘었어요. 사진을 줄여주세요."
        "IMAGE_CONSENT_REQUIRED" -> "사진을 공개하려면 사진 공개에 동의해주세요."
        "PUBLIC_IMAGE_UNAVAILABLE" -> "이 사진은 공개할 수 없어요. 다른 사진을 골라주세요."
        "RESOURCE_NOT_FOUND" -> "이미 삭제됐거나 바뀐 항목이에요. 가족 정보를 새로고침해주세요."
        "READING_NOT_FINISHED" -> "마지막 문장까지 읽은 뒤에 완독으로 저장할 수 있어요."
        "COMPLETION_CONFLICT" -> "이미 다른 내용으로 완독을 저장했어요. 활동 기록에서 확인해주세요."
        "ACCOUNT_CHANGED_RETRY" -> "계정 정보가 방금 바뀌었어요. 다시 한 번 시도해주세요."
        "ALREADY_DELETED" -> "예전에 저장했다가 지운 항목이에요. 한 번 더 누르면 새로 저장해요."
        "OWN_VOICE_SAMPLE_REQUIRED" -> "녹음 원본이 남아 있지 않아요. 새로 녹음해서 등록해 주세요."
        "SAMPLE_NOT_SPEECH" -> StoryWav.notSpeechHint
        "VOICE_RETRY_NOT_ALLOWED" -> "이 목소리는 다시 시도할 수 없어요. 기존 등록을 삭제한 뒤 다시 녹음해 주세요."
        "VOICE_DELETE_FAILED" -> "목소리를 지우지 못했어요. 잠시 뒤 다시 시도해 주세요."
        "GOOGLE_NOT_CONFIGURED" -> "Google 로그인 설정을 준비 중이에요. 이메일 로그인을 이용해주세요."
        "GOOGLE_CANCELLED" -> "Google 로그인을 취소했어요."
        "GOOGLE_BROWSER_API_UNAVAILABLE" -> "Google 로그인을 준비 중이에요. 기존 이메일 계정으로 로그인할 수 있어요."
        "GOOGLE_BROWSER_UNAVAILABLE" -> "Google 로그인 화면을 열 수 없어요. 브라우저를 사용할 수 있는지 확인해주세요."
        "GOOGLE_OAUTH_CONFIGURATION" -> "Google 로그인 주소를 확인할 수 없어요. 잠시 후 다시 시도해주세요."
        // None of these can succeed by sending the same request again: the attempt itself is spent.
        "GOOGLE_LOGIN_REQUIRED", "GOOGLE_TOKEN_INVALID", "GOOGLE_CHALLENGE_INVALID", "GOOGLE_PKCE_INVALID",
        "GOOGLE_BROWSER_CODE_INVALID", "GOOGLE_BROWSER_CODE_EXPIRED", "GOOGLE_BROWSER_CODE_USED",
        "GOOGLE_RESTART_REQUIRED" -> "Google 인증을 다시 시작해주세요."
        "GOOGLE_CREDENTIAL_FAILED" -> "Google 로그인을 완료하지 못했어요. 다시 시도해주세요."
        "GOOGLE_LINK_REQUIRED" -> "같은 이메일의 계정이 있어요. 이메일로 로그인한 뒤 내 프로필에서 Google을 연결해주세요."
        "GOOGLE_ACCOUNT_CONFLICT", "GOOGLE_EMAIL_MISMATCH" -> "현재 계정과 같은 이메일의 Google 계정을 선택해주세요. 다른 계정에 연결된 계정은 사용할 수 없어요."
        "POLICY_NOT_CONFIGURED" -> "현재 회원가입을 준비 중이에요. 기존 계정으로 로그인할 수 있어요."
        "POLICY_CONSENT_REQUIRED" -> "현재 버전의 필수 문서를 확인하고 동의해주세요."
        "PASSWORD_RESET_NOT_CONFIGURED" -> "비밀번호 재설정 메일을 준비 중이에요. 설정 완료 후 이용해주세요."
        "TRANSFER_FAMILY_OWNERSHIP" -> "다른 가족 구성원을 관리자로 지정한 후 탈퇴해주세요."
        "INVALID_CREDENTIALS" -> "이메일과 비밀번호를 확인해주세요."
        "EMAIL_EXISTS" -> "이미 가입한 이메일이에요. 로그인해주세요."
        "SESSION_EXPIRED" -> "세션이 만료됐어요. 다시 로그인해주세요."
        "OWN_REVIEW_HELPFUL", "OWN_REVIEW_REPORT" -> "다른 보호자의 후기에만 반응하거나 신고할 수 있어요."
        "PUBLIC_SHARING_DISABLED" -> "공개 후기를 준비 중이에요. 가족 기록은 계속 이용할 수 있어요."
        "REVIEW_NOT_FOUND" -> "이 후기를 열 수 없어요. 원본 기록과 접근 권한을 확인해주세요."
        "REVIEW_ALREADY_EXISTS" -> "이미 후기가 있어요. 내 후기 관리에서 확인해주세요."
        "DELETION_NOT_FOUND" -> "삭제 접수증을 확인할 수 없어요. 접수일로부터 30일 동안 조회할 수 있어요."
        "REVIEW_VERSION_OR_STATE", "VERSION_CONFLICT" -> "다른 변경이 먼저 저장됐어요. 최신 내용을 확인한 뒤 다시 시도해주세요."
        "READ_TOO_SHORT" -> "함께 읽은 시간이 1초 이상일 때 완독 기록을 저장할 수 있어요."
        "VOICE_EXISTS" -> "이미 등록된 내 목소리가 있어요. 목록을 새로고침해주세요."
        "SAMPLE_TOO_SHORT" -> StoryWav.voiceLengthHint
        "QUOTA_EXCEEDED" -> "지금은 목소리를 만들 수 없어요. AI 사용 한도를 확인해 주세요."
        "VOICE_LOOKUP_FAILED" -> "AI 서버가 응답하지 않아 상태를 확인하지 못했어요. 잠시 뒤 다시 확인해 주세요."
        "RETRY_LIMIT" -> "이번 작업은 더 재시도할 수 없어요. 가족 목소리 동화를 새로 준비해 주세요."
        "STORY_CHANGED" -> "동화 본문이 바뀌었어요. 새 읽기를 시작해주세요."
        "READY_CAST_VOICES_REQUIRED", "VOICE_NOT_READY", "CASTING_INCOMPLETE" -> "모든 배역에 등록이 완료된 가족 목소리를 배정해주세요."
        "AI_DISABLED", "AI_UNAVAILABLE" -> "음성 생성 서비스를 사용할 수 없어요. 직접 읽기와 문장 녹음을 이용해주세요."
        "CONTENT_NOT_FOUND" -> "게시된 놀이를 찾을 수 없어요. 다시 추천받아 주세요."
        "RECOMMENDATION_NOT_FOUND" -> "선택한 아이 정보를 확인한 뒤 다시 시도해주세요."
        "ACTIVITY_NOT_FOUND" -> "활동 기록을 찾을 수 없어요. 목록을 새로고침해주세요."
        "LAST_OWNER" -> "다른 관리자를 지정한 뒤 변경해주세요."
        "INVITE_EXPIRED", "INVITE_USED" -> "사용할 수 없는 초대예요. 새 초대를 요청해주세요."
        "INVITE_ALREADY_CREATED" -> "이전 발급 요청이 처리됐어요. 토큰을 받지 못했다면 발급한 초대 목록에서 해당 초대를 선택하고 새 초대를 발급해주세요."
        else -> when (e.status) {
            400 -> "입력 형식을 확인해주세요."
            403 -> "이 작업을 할 권한이 없어요."
            404 -> "찾는 정보가 없어요. 이미 지워졌거나 바뀌었을 수 있어요. 새로고침한 뒤 다시 확인해주세요."
            413 -> "보내려는 파일이 너무 커요. 더 작은 파일로 다시 시도해주세요."
            409 -> "이미 등록됐거나 변경된 항목이에요. 정보를 다시 확인해주세요."
            429 -> "요청이 많아요. 잠시 뒤 다시 시도해주세요."
            else -> "서버에서 요청을 처리하지 못했어요. 다시 시도해주세요."
        }
    }
}

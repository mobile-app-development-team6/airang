package com.airang.app.hosted

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.os.PersistableBundle
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.airang.app.ui.*
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val inviteTime = DateTimeFormatter.ofPattern("uuuu.MM.dd HH:mm", Locale.KOREA).withZone(korea)
/** A server timestamp (UTC) as a Korean reader expects it. An unreadable value is shown as it is. */
internal fun seoulTime(iso: String) = runCatching { inviteTime.format(Instant.parse(iso)) + " (서울)" }.getOrDefault(iso)
private fun inviteRole(role: String) = if (role == "owner") "가족 관리자" else "가족 구성원"
private fun stateLabel(state: String) = when (state) {
    "active" -> "사용 가능"
    "used" -> "사용됨"
    "expired" -> "만료됨"
    "revoked" -> "취소됨"
    else -> "상태 확인 필요"
}

/**
 * What the invited person receives. A bare 43-character token says nothing about what it is,
 * which permission it grants or where to enter it. The token stays on its own last line.
 */
internal fun inviteMessage(role: String, expiresAt: String, token: String) = listOf(
    "AIRANG 가족 초대예요. (${inviteRole(role)} 권한)",
    "AIRANG 앱의 ‘초대로 가족 참여’에 아래 토큰을 붙여 넣어 주세요.",
    "$expiresAt(서울)까지 한 번만 쓸 수 있어요.",
    "",
    token,
).joinToString("\n")

private val inviteToken = Regex("(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])")

/** Accepts the whole shared message as well as the token alone, so the receiver can paste what they got. */
internal fun inviteTokenFrom(input: String): String {
    val found = inviteToken.findAll(input).map { it.value }.distinct().toList()
    return if (found.size == 1) found.single() else input.take(80)
}

private fun inviteError(e: Exception) = when ((e as? ApiError)?.status) {
    403 -> "가족 관리자만 초대 상태를 확인할 수 있어요."
    404 -> "가족이나 초대를 찾을 수 없어요."
    else -> "초대 상태를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요."
}

@Composable internal fun FamilyInvite(f: FamilyDetails, revision: Int, vm: HostedAccountModel, enabled: Boolean) {
    Intro("가족을 초대해요", "함께 돌볼 분에게 초대 토큰을 전해주세요.")
    var roleLabel by rememberSaveable { mutableStateOf("가족 구성원") }
    val role = if (roleLabel == "가족 관리자") "owner" else "member"
    Choices(listOf("가족 구성원", "가족 관리자"), roleLabel, { if (enabled) roleLabel = it })
    if (role == "owner") Notice("관리자 초대예요", "새 초대로 참여하면 구성원 초대·제외와 권한 변경을 할 수 있어요.")
    PrimaryButton("초대 발급", { vm.invite(role) }, enabled = enabled, arrow = false)

    var selectedId by rememberSaveable(f.invite?.id) { mutableStateOf(f.invite?.id) }
    var refresh by remember { mutableIntStateOf(0) }
    val lifecycle by LocalLifecycleOwner.current.lifecycle.currentStateFlow.collectAsState()
    if (lifecycle == Lifecycle.State.RESUMED) key(f.family.id, revision) {
        val historyLoading = remember { mutableStateOf(true) }
        val detailLoading = remember(selectedId) { mutableStateOf(false) }
        var checkedInvite by remember(selectedId, refresh) { mutableStateOf<InviteStatus?>(null) }
        ScreenRefresh(historyLoading.value || detailLoading.value, enabled) {
            if (!historyLoading.value && !detailLoading.value) {
                historyLoading.value = true
                refresh++
            }
        }
        selectedId?.let { id -> key(id) {
            InviteDetails(f.family.id, id, f.invite?.takeIf { it.id == id }?.token, role, vm, enabled, refresh, detailLoading) {
                checkedInvite = it
            }
        } }
        InviteHistory(f.family.id, vm, enabled, refresh, historyLoading, checkedInvite) { selectedId = it }
    }
}

@Composable private fun InviteHistory(familyId: String, vm: HostedAccountModel, enabled: Boolean,
    refresh: Int, loadingState: MutableState<Boolean>, checkedInvite: InviteStatus?, open: (String) -> Unit) {
    var items by remember { mutableStateOf<List<InviteStatus>>(emptyList()) }
    var next by remember { mutableStateOf<String?>(null) }
    var cursor by remember(refresh) { mutableStateOf<String?>(null) }
    var loading by loadingState
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(refresh, cursor, attempt) {
        loading = true
        error = null
        try {
            val page = vm.invitePage(familyId, cursor)
            items = if (cursor == null) page.items else (items + page.items).distinctBy { it.id }
            next = page.nextCursor
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = inviteError(e) }
        finally { loading = false }
    }
    AText("발급한 초대", 16, true)
    if (loading) SkeletonRows()
    error?.let {
        AText(it)
        if (!loading) PrimaryButton("다시 시도", { attempt++ }, enabled = enabled, secondary = true, arrow = false)
    }
    if (!loading && error == null && items.isEmpty()) AText("발급한 초대가 없어요.")
    items.forEach { listed ->
        val item = checkedInvite?.takeIf { it.id == listed.id } ?: listed
        val at = inviteTime.format(Instant.parse(item.expiresAt))
        MyRow("${inviteRole(item.role)} · ${stateLabel(item.state)}", "만료 $at (서울)", enabled) { open(item.id) }
    }
    if (!loading && error == null && next != null)
        PrimaryButton("이전 초대 더 보기", { cursor = next }, enabled = enabled, secondary = true)
}

@Composable private fun InviteDetails(familyId: String, id: String, token: String?, role: String,
    vm: HostedAccountModel, enabled: Boolean, refresh: Int, loadingState: MutableState<Boolean>, onRead: (InviteStatus) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var status by remember { mutableStateOf<InviteStatus?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var checking by loadingState
    var feedback by remember { mutableStateOf("") }
    suspend fun read(): InviteStatus? {
        if (checking) return null
        checking = true
        error = null
        return try { vm.inviteStatus(familyId, id).also { status = it; onRead(it) } }
        catch (e: CancellationException) { throw e }
        catch (e: Exception) { status = null; error = inviteError(e); null }
        finally { checking = false }
    }
    LaunchedEffect(refresh) { read() }
    WhiteCard {
        AText("선택한 초대", 16, true)
        error?.let { AText(it) }
        val row = status
        if (row == null) {
            if (checking) AText("초대 상태를 확인하고 있어요.")
            else PrimaryButton("상태 다시 확인", { scope.launch { read() } }, enabled = enabled, secondary = true, arrow = false)
            return@WhiteCard
        }
        AText("${inviteRole(row.role)} · ${stateLabel(row.state)}")
        val expiry = Instant.parse(row.expiresAt)
        AText("만료 ${inviteTime.format(expiry)} (서울)", 12)
        row.usedAt?.let { AText("사용 ${inviteTime.format(Instant.parse(it))} (서울)", 12) }
        row.revokedAt?.let { AText("취소 ${inviteTime.format(Instant.parse(it))} (서울)", 12) }
        if (row.state == "active") {
            var now by remember { mutableStateOf(Instant.now()) }
            LaunchedEffect(expiry) {
                while (expiry > now) {
                    delay(minOf(60_000L, (expiry.toEpochMilli() - System.currentTimeMillis()).coerceAtLeast(1)))
                    now = Instant.now()
                }
                read()
            }
            if (expiry > now) {
                val minutes = (expiry.toEpochMilli() - now.toEpochMilli() + 59_999) / 60_000
                AText("만료까지 ${minutes / 60}시간 ${minutes % 60}분", 12)
                if (token == null) AText("토큰은 발급 직후에만 보여요. 다시 전달하려면 새 초대를 발급해주세요.", 12)
                else {
                    fun useToken(action: () -> Unit) {
                        if (checking) return
                        scope.launch {
                            if (read()?.state == "active" && expiry > Instant.now()) action()
                        }
                    }
                    AText(token)
                    PrimaryButton("초대 토큰 복사", { useToken {
                        val clip = ClipData.newPlainText("AIRANG 가족 초대", token)
                        clip.description.extras = PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
                        context.getSystemService(ClipboardManager::class.java).setPrimaryClip(clip)
                        feedback = "초대 토큰을 복사했어요."
                    } }, enabled = enabled && !checking, secondary = true)
                    PrimaryButton("초대 공유", { useToken {
                        val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                            .putExtra(Intent.EXTRA_TEXT, inviteMessage(row.role, inviteTime.format(expiry), token))
                        try { context.startActivity(Intent.createChooser(send, "가족 초대 공유")) }
                        catch (_: ActivityNotFoundException) { feedback = "공유할 앱을 찾지 못했어요. 토큰을 복사해서 전달해주세요." }
                    } }, enabled = enabled && !checking, secondary = true)
                    if (feedback.isNotBlank()) AText(feedback, 12)
                }
            }
            ConfirmAction("초대 취소", "이 초대를 취소할까요?", enabled && !checking) { vm.revoke(id) }
        }
        val prefix = if (row.state == "active") "이 초대를 취소하고 " else ""
        ConfirmAction("새 초대 발급", "${prefix}${inviteRole(role)} 권한으로 새 초대를 발급할까요?", enabled && !checking) {
            vm.invite(role, replaceId = id)
        }
    }
}

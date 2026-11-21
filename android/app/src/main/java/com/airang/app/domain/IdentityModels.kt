package com.airang.app.domain

import java.time.YearMonth
import java.time.temporal.ChronoUnit
import java.util.Locale

enum class IdentityScreen(val specId: String, val title: String, val nodeId: String) {
    START("AU-01", "AIRANG", "154:202"), LOGIN("AU-02", "로그인", "154:298"),
    SIGNUP("AU-03", "회원가입", "154:361"), RESET("AU-04", "비밀번호 재설정", "154:430"),
    CONNECT("OB-01", "가족 연결", "154:496"), CHILD("OB-02", "아이 프로필", "154:569"),
    SUPPLIES("OB-03", "집에 있는 준비물", "154:642"), WELCOME("OB-04", "가족 초대 시작", "154:721"),
    FAMILY("FM-01", "우리 가족", "155:686"), INVITE("FM-02", "가족 초대", "155:834"),
    MAIN("MY-01", "마이", "162:2139")
}

enum class FamilyRole(val label: String) { OWNER("가족 관리자"), PARENT("부모"), GRANDPARENT("조부모") }
enum class SetupStep { CHILD, SUPPLIES, INVITE, DONE }
enum class VoiceStatus(val label: String) { NONE("목소리 등록 전"), PREPARING("목소리 준비 중"), READY("목소리 준비됨") }
data class LocalAccount(val id: String, val email: String, val name: String = "보호자", val district: String = "")
data class FamilyMember(val userId: String, val name: String, val role: FamilyRole, val voice: VoiceStatus = VoiceStatus.NONE)
data class ChildProfile(val name: String, val birthMonth: String, val birthDay: Int? = null) {
    fun age(today: YearMonth = YearMonth.now()): Int = (ChronoUnit.MONTHS.between(YearMonth.parse(birthMonth), today) / 12).toInt()
}
data class FamilyProfile(
    val id: String, val name: String, val members: List<FamilyMember>, val child: ChildProfile? = null,
    val supplies: Set<String> = emptySet(), val step: SetupStep = SetupStep.CHILD
)
data class FamilyInvite(val code: String, val familyId: String, val role: FamilyRole, val expiresAt: Long, val revoked: Boolean = false)
data class InvitePreview(val invite: FamilyInvite, val familyName: String)
data class IdentityData(
    val accounts: List<LocalAccount> = emptyList(), val families: List<FamilyProfile> = emptyList(),
    val invites: List<FamilyInvite> = emptyList(), val activeUserId: String? = null, val resetAvailableAt: Long = 0
) {
    val account get() = accounts.find { it.id == activeUserId }
    val family get() = families.find { f -> f.members.any { it.userId == activeUserId } }
    val member get() = family?.members?.find { it.userId == activeUserId }
    val canManage get() = member?.role == FamilyRole.OWNER
}

/** Non-secret draft only. Passwords never enter this object or a persisted store. */
data class IdentityDraft(
    val screen: IdentityScreen = IdentityScreen.START, val returnTo: IdentityScreen = IdentityScreen.MAIN,
    val inviteReturnTo: IdentityScreen = IdentityScreen.FAMILY, val editing: Boolean = false,
    val loginEmail: String = "", val signupEmail: String = "", val resetEmail: String = "",
    val childName: String = "", val birthMonth: String = "", val supplies: Set<String> = emptySet(),
    val inviteCode: String = "", val inviteRole: FamilyRole = FamilyRole.PARENT,
    val adult: Boolean = false, val terms: Boolean = false, val privacy: Boolean = false, val birthDay: Int? = null
)

object IdentityRules {
    val districts = listOf("", "동작구", "관악구", "서초구", "강남구", "용산구", "영등포구", "종로구", "중구", "성동구", "광진구", "동대문구", "중랑구", "성북구", "강북구", "도봉구", "노원구", "은평구", "서대문구", "마포구", "양천구", "강서구", "구로구", "금천구", "송파구", "강동구")
    fun validProfileName(value: String) = value.trim().length in 1..20 && value.trim().all { it.isLetterOrDigit() || it == ' ' }
    val supplyGroups = linkedMapOf("만들기" to listOf("종이컵", "색종이", "크레용"), "놀이" to listOf("블록", "인형", "공"), "일상 재료" to listOf("신문지", "수건", "상자"))
    val supplies = supplyGroups.values.flatten().toSet()
    fun email(value: String) = value.trim().lowercase(Locale.ROOT)
    fun validEmail(value: String) = email(value).length <= 254 && Regex("^[^\\s@]+@[^\\s@.]+(?:\\.[^\\s@.]+)+$").matches(email(value))
    const val passwordRange = "8~128자"

    fun validPassword(value: String): Boolean {
        // Match the server validator's Unicode length, including emoji presentation selectors.
        val count = value.codePointCount(0, value.length) - value.indices.count { i ->
            i > 0 && value[i] in '\uFE0E'..'\uFE0F' && value[i - 1] !in '\uFE0E'..'\uFE0F'
        }
        return count in 8..128
    }
    fun code(value: String) = value.filterNot(Char::isWhitespace).uppercase(Locale.ROOT)
    fun birth(value: String): YearMonth? = runCatching { YearMonth.parse(value) }.getOrNull()
    fun childError(name: String, month: String, today: YearMonth = YearMonth.now()): String? = when {
        name.trim().isEmpty() -> "아이 이름이나 별명을 입력해주세요."
        name.trim().length > 40 -> "이름은 40자까지 입력할 수 있어요."
        birth(month) == null -> "태어난 연월을 YYYY-MM 형식으로 입력해주세요."
        birth(month)!! > today -> "미래의 연월은 선택할 수 없어요."
        else -> null
    }
    fun entry(data: IdentityData): IdentityScreen = when {
        data.account == null -> IdentityScreen.START
        data.family == null -> IdentityScreen.CONNECT
        data.family!!.step == SetupStep.CHILD -> IdentityScreen.CHILD
        data.family!!.step == SetupStep.SUPPLIES -> IdentityScreen.SUPPLIES
        data.family!!.step == SetupStep.INVITE -> IdentityScreen.WELCOME
        else -> IdentityScreen.MAIN
    }
    fun restore(data: IdentityData, draft: IdentityDraft): IdentityDraft {
        val allowed = when (entry(data)) {
            IdentityScreen.START -> setOf(IdentityScreen.START, IdentityScreen.LOGIN, IdentityScreen.SIGNUP, IdentityScreen.RESET)
            IdentityScreen.CONNECT -> setOf(IdentityScreen.CONNECT)
            IdentityScreen.CHILD -> setOf(IdentityScreen.CHILD)
            IdentityScreen.SUPPLIES -> setOf(IdentityScreen.CHILD, IdentityScreen.SUPPLIES)
            IdentityScreen.WELCOME -> setOf(IdentityScreen.CHILD, IdentityScreen.SUPPLIES, IdentityScreen.WELCOME, IdentityScreen.INVITE)
            else -> setOf(IdentityScreen.MAIN, IdentityScreen.FAMILY, IdentityScreen.CHILD, IdentityScreen.SUPPLIES, IdentityScreen.INVITE)
        }
        if (draft.screen !in allowed || draft.screen == IdentityScreen.INVITE && !data.canManage)
            return draft.copy(screen = entry(data), editing = false)
        return draft
    }
}

/** Stable storage scope: pre-auth records remain attached to the demo family. */
data class FamilyPlayContext(val familyId: String, val userId: String, val child: ChildProfile, val authorName: String, val supplies: Set<String>) {
    val recordsName get() = if (familyId == "demo-family") "airang_records_v1" else "airang_records_$familyId"
    val sessionName get() = if (familyId == "demo-family" && userId == "mock-parent") "airang_session_v1" else "airang_session_${familyId}_$userId"
}

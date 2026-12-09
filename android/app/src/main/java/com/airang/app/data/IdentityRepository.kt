package com.airang.app.data

import com.airang.app.domain.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.YearMonth
import java.util.UUID

interface IdentityStorage {
    suspend fun read(): IdentityData?
    suspend fun write(value: IdentityData)
}
interface IdentityDraftStorage {
    fun read(userId: String?): IdentityDraft
    fun write(userId: String?, draft: IdentityDraft)
}
enum class IdentityOperation { LOAD, AUTH, RESET, FAMILY, CHILD, SUPPLIES, INVITE, JOIN }
class IdentityFailure(val field: String? = null, message: String) : IllegalStateException(message)
interface IdentityRepository {
    suspend fun load(): IdentityData
    suspend fun login(email: String, password: String): IdentityData
    suspend fun register(email: String, password: String, confirmed: Boolean): IdentityData
    suspend fun google(): IdentityData
    suspend fun logout(): IdentityData
    suspend fun reset(email: String): IdentityData
    suspend fun createFamily(): IdentityData
    suspend fun saveProfile(name: String, addressAs: String, district: String): IdentityData
    suspend fun saveChild(profile: ChildProfile): IdentityData
    suspend fun saveSupplies(values: Set<String>): IdentityData
    suspend fun finishSetup(): IdentityData
    suspend fun previewInvite(code: String): InvitePreview
    suspend fun acceptInvite(code: String): IdentityData
    suspend fun issueInvite(role: FamilyRole): IdentityData
}

/** Local simulator: checks form shape only; never verifies or stores passwords/tokens. */
class MockIdentityRepository(
    private val storage: IdentityStorage, private val legacyInstallation: Boolean = false,
    private val latencyMs: Long = 350, private val now: () -> Long = System::currentTimeMillis,
    private val today: () -> YearMonth = YearMonth::now, private val inviteLifetimeMs: Long = 86_400_000
) : IdentityRepository {
    private val mutex = Mutex()
    var failNext: IdentityOperation? = null
    private suspend fun before(op: IdentityOperation) {
        delay(latencyMs)
        if (failNext == op) { failNext = null; throw IdentityFailure(message = "처리하지 못했어요. 입력한 내용은 그대로예요. 다시 시도해주세요.") }
    }
    private suspend fun current(): IdentityData = storage.read() ?: seed().also { storage.write(it) }
    private fun seed(): IdentityData {
        val family = FamilyProfile("demo-family", "지우네", listOf(
            FamilyMember("mock-parent", "아빠", FamilyRole.OWNER, VoiceStatus.READY),
            FamilyMember("demo-mother", "엄마", FamilyRole.PARENT, VoiceStatus.READY),
            FamilyMember("demo-grandparent", "할머니", FamilyRole.GRANDPARENT)),
            ChildProfile("지우", today().minusYears(4).toString()), setOf("종이컵", "블록", "신문지"), SetupStep.DONE)
        return IdentityData(listOf(LocalAccount("mock-parent", "caregiver@example.com", "다정한아빠")), listOf(family),
            listOf(FamilyInvite("AIR240", family.id, FamilyRole.GRANDPARENT, now() + inviteLifetimeMs),
                FamilyInvite("AIR241", family.id, FamilyRole.PARENT, now() + inviteLifetimeMs),
                FamilyInvite("AIR000", family.id, FamilyRole.PARENT, now() - 1)),
            activeUserId = if (legacyInstallation) "mock-parent" else null)
    }
    private suspend fun update(op: IdentityOperation, change: (IdentityData) -> IdentityData): IdentityData = mutex.withLock {
        before(op)
        val next = change(current())
        storage.write(next)
        next
    }
    override suspend fun saveProfile(name: String, addressAs: String, district: String) = update(IdentityOperation.FAMILY) { data ->
        val account = checkNotNull(data.account)
        val family = checkNotNull(data.family)
        require(IdentityRules.validProfileName(name) && IdentityRules.validProfileName(addressAs) && district in IdentityRules.districts) { "닉네임과 호칭을 확인해주세요." }
        data.copy(accounts = data.accounts.map { if (it.id == account.id) it.copy(name = name.trim(), district = district) else it },
            families = data.families.map { if (it.id != family.id) it else it.copy(members = it.members.map { member ->
                if (member.userId == account.id) member.copy(name = addressAs.trim()) else member
            }) })
    }
    override suspend fun load(): IdentityData = mutex.withLock { before(IdentityOperation.LOAD); current() }
    private fun credentials(email: String, password: String) {
        if (!IdentityRules.validEmail(email)) throw IdentityFailure("email", "이메일 형식을 확인해주세요.")
        if (!IdentityRules.validPassword(password)) throw IdentityFailure("password", "비밀번호는 ${IdentityRules.passwordRange}로 입력해주세요.")
    }
    override suspend fun login(email: String, password: String) = update(IdentityOperation.AUTH) { d ->
        credentials(email, password)
        val account = d.accounts.find { it.email == IdentityRules.email(email) }
            ?: throw IdentityFailure("email", "이 기기에 등록된 체험 계정이 없어요. 회원가입부터 진행해주세요.")
        d.copy(activeUserId = account.id)
    }
    override suspend fun register(email: String, password: String, confirmed: Boolean) = update(IdentityOperation.AUTH) { d ->
        credentials(email, password)
        check(confirmed) { "필수 동의를 확인해주세요." }
        if (d.accounts.any { it.email == IdentityRules.email(email) }) throw IdentityFailure("email", "이미 등록된 이메일이에요. 로그인해주세요.")
        val account = LocalAccount(UUID.randomUUID().toString(), IdentityRules.email(email))
        d.copy(accounts = d.accounts + account, activeUserId = account.id)
    }
    override suspend fun google() = update(IdentityOperation.AUTH) { d ->
        val account = d.accounts.find { it.id == "mock-google" } ?: LocalAccount("mock-google", "google@airang.test", "Google 체험 보호자")
        d.copy(accounts = d.accounts.filterNot { it.id == account.id } + account, activeUserId = account.id)
    }
    override suspend fun logout() = update(IdentityOperation.AUTH) { it.copy(activeUserId = null) }
    override suspend fun reset(email: String) = update(IdentityOperation.RESET) { d ->
        if (!IdentityRules.validEmail(email)) throw IdentityFailure("email", "이메일 형식을 확인해주세요.")
        check(now() >= d.resetAvailableAt) { "잠시 후 다시 요청해주세요." }
        d.copy(resetAvailableAt = now() + 60_000) // Same response for known and unknown accounts.
    }
    private fun account(d: IdentityData) = d.account ?: throw IdentityFailure(message = "로그인 후 다시 이용해주세요.")
    private fun owned(d: IdentityData): FamilyProfile {
        account(d)
        if (!d.canManage) throw IdentityFailure(message = "가족 관리자만 변경할 수 있어요.")
        return checkNotNull(d.family)
    }
    private fun replace(d: IdentityData, family: FamilyProfile) = d.copy(families = d.families.filterNot { it.id == family.id } + family)
    override suspend fun createFamily() = update(IdentityOperation.FAMILY) { d ->
        val a = account(d)
        if (d.family != null) d else replace(d, FamilyProfile(UUID.randomUUID().toString(), "우리 가족", listOf(FamilyMember(a.id, "보호자", FamilyRole.OWNER))))
    }
    override suspend fun saveChild(profile: ChildProfile) = update(IdentityOperation.CHILD) { d ->
        val f = owned(d)
        IdentityRules.childError(profile.name, profile.birthMonth, today())?.let { throw IdentityFailure("child", it) }
        replace(d, f.copy(child = profile.copy(name = profile.name.trim()), name = "${profile.name.trim()}네",
            step = if (f.step == SetupStep.CHILD) SetupStep.SUPPLIES else f.step))
    }
    override suspend fun saveSupplies(values: Set<String>) = update(IdentityOperation.SUPPLIES) { d ->
        val f = owned(d)
        check(f.child != null) { "아이 정보를 먼저 저장해주세요." }
        require(IdentityRules.supplies.containsAll(values))
        replace(d, f.copy(supplies = values.toSet(), step = if (f.step == SetupStep.SUPPLIES) SetupStep.INVITE else f.step))
    }
    override suspend fun finishSetup() = update(IdentityOperation.FAMILY) { d ->
        val f = owned(d)
        check(f.child != null && f.step in setOf(SetupStep.INVITE, SetupStep.DONE))
        replace(d, f.copy(step = SetupStep.DONE))
    }
    private fun validInvite(d: IdentityData, code: String): FamilyInvite {
        val a = account(d)
        val invite = d.invites.find { it.code == IdentityRules.code(code) }
            ?: throw IdentityFailure("code", "초대 코드를 찾을 수 없어요. 코드를 확인해주세요.")
        if (invite.revoked) throw IdentityFailure("code", "새 코드가 발급되어 이전 코드는 사용할 수 없어요.")
        if (invite.expiresAt <= now()) throw IdentityFailure("code", "만료된 초대예요. 가족에게 새 코드를 요청해주세요.")
        if (d.families.any { it.id == invite.familyId && it.members.any { m -> m.userId == a.id } })
            throw IdentityFailure("code", "이미 참여한 가족이에요.")
        if (d.family != null) throw IdentityFailure("code", "이미 다른 가족에 연결되어 있어요.")
        return invite
    }
    override suspend fun previewInvite(code: String): InvitePreview = mutex.withLock {
        before(IdentityOperation.INVITE)
        val d = current(); val invite = validInvite(d, code)
        InvitePreview(invite, d.families.single { it.id == invite.familyId }.name)
    }
    override suspend fun acceptInvite(code: String) = update(IdentityOperation.JOIN) { d ->
        val invite = validInvite(d, code) // Revalidate after preview: expiry/revocation can change.
        val f = d.families.single { it.id == invite.familyId }
        check(f.child != null && f.step in setOf(SetupStep.INVITE, SetupStep.DONE)) { "가족 설정을 마친 뒤 참여할 수 있어요." }
        replace(d, f.copy(members = f.members + FamilyMember(account(d).id, if (invite.role == FamilyRole.GRANDPARENT) "조부모" else "부모", invite.role), step = SetupStep.DONE))
    }
    override suspend fun issueInvite(role: FamilyRole) = update(IdentityOperation.INVITE) { d ->
        val f = owned(d)
        require(role != FamilyRole.OWNER)
        check(f.child != null && f.step in setOf(SetupStep.INVITE, SetupStep.DONE))
        val invite = FamilyInvite("AIR" + UUID.randomUUID().toString().replace("-", "").take(8).uppercase(), f.id, role, now() + inviteLifetimeMs)
        d.copy(invites = d.invites.map { if (it.familyId == f.id) it.copy(revoked = true) else it } + invite)
    }
}

/** Production mode never initializes the local account/family simulator. */
class UnconfiguredIdentityRepository : IdentityRepository {
    private fun unavailable(): Nothing = throw IdentityFailure(message = "실제 인증·가족 서비스 연결이 아직 설정되지 않았어요.")
    override suspend fun saveProfile(name: String, addressAs: String, district: String): IdentityData = unavailable()
    override suspend fun load(): IdentityData = unavailable()
    override suspend fun login(email: String, password: String): IdentityData = unavailable()
    override suspend fun register(email: String, password: String, confirmed: Boolean): IdentityData = unavailable()
    override suspend fun google(): IdentityData = unavailable()
    override suspend fun logout(): IdentityData = unavailable()
    override suspend fun reset(email: String): IdentityData = unavailable()
    override suspend fun createFamily(): IdentityData = unavailable()
    override suspend fun saveChild(profile: ChildProfile): IdentityData = unavailable()
    override suspend fun saveSupplies(values: Set<String>): IdentityData = unavailable()
    override suspend fun finishSetup(): IdentityData = unavailable()
    override suspend fun previewInvite(code: String): InvitePreview = unavailable()
    override suspend fun acceptInvite(code: String): IdentityData = unavailable()
    override suspend fun issueInvite(role: FamilyRole): IdentityData = unavailable()
}

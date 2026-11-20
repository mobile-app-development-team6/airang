package com.airang.app.data

import android.content.Context
import com.airang.app.domain.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

class LocalIdentityStorage(context: Context, name: String = "airang_identity_v1") : IdentityStorage {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    override suspend fun read(): IdentityData? = withContext(Dispatchers.IO) {
        prefs.getString("data", null)?.let(IdentityJson::decode)
    }
    override suspend fun write(value: IdentityData) = withContext(Dispatchers.IO) {
        check(prefs.edit().putString("data", IdentityJson.encode(value)).commit()) { "가족 정보를 기기에 저장하지 못했어요. 다시 시도해주세요." }
    }
}

class LocalIdentityDraftStorage(context: Context, name: String = "airang_identity_drafts_v1") : IdentityDraftStorage {
    private val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
    override fun read(userId: String?): IdentityDraft {
        val raw = prefs.getString(userId ?: "signed-out", null) ?: return IdentityDraft()
        val o = JSONObject(raw)
        return IdentityDraft(IdentityScreen.valueOf(o.getString("screen")), IdentityScreen.valueOf(o.getString("returnTo")),
            IdentityScreen.valueOf(o.getString("inviteReturnTo")), o.getBoolean("editing"), o.getString("loginEmail"),
            o.getString("signupEmail"), o.getString("resetEmail"), o.getString("childName"), o.getString("birthMonth"),
            o.getJSONArray("supplies").strings().toSet(), o.getString("inviteCode"), FamilyRole.valueOf(o.getString("inviteRole")),
            o.getBoolean("adult"), o.getBoolean("terms"), o.getBoolean("privacy"), o.optInt("birthDay").takeIf { it in 1..31 })
    }
    override fun write(userId: String?, draft: IdentityDraft) {
        val o = JSONObject().apply {
            put("screen", draft.screen.name); put("returnTo", draft.returnTo.name); put("inviteReturnTo", draft.inviteReturnTo.name)
            put("editing", draft.editing); put("loginEmail", draft.loginEmail); put("signupEmail", draft.signupEmail); put("resetEmail", draft.resetEmail)
            put("birthDay", draft.birthDay); put("childName", draft.childName); put("birthMonth", draft.birthMonth); put("supplies", JSONArray(draft.supplies.toList()))
            put("inviteCode", draft.inviteCode); put("inviteRole", draft.inviteRole.name)
            put("adult", draft.adult); put("terms", draft.terms); put("privacy", draft.privacy)
        }
        prefs.edit().putString(userId ?: "signed-out", o.toString()).apply()
    }
}

private fun JSONArray.strings() = List(length()) { getString(it) }
private fun <T> JSONArray.objects(map: (JSONObject) -> T) = List(length()) { map(getJSONObject(it)) }
private fun <T> List<T>.json(map: (T) -> JSONObject) = JSONArray().also { array -> forEach { array.put(map(it)) } }

/** Parse failures propagate. A corrupt family store must never become an empty writable family. */
internal object IdentityJson {
    fun encode(d: IdentityData): String = JSONObject().apply {
        put("version", 1); put("activeUserId", d.activeUserId ?: JSONObject.NULL); put("resetAvailableAt", d.resetAvailableAt)
        put("accounts", d.accounts.json { JSONObject().put("id", it.id).put("email", it.email).put("name", it.name).put("district", it.district) })
        put("families", d.families.json { f -> JSONObject().apply {
            put("id", f.id); put("name", f.name); put("step", f.step.name); put("supplies", JSONArray(f.supplies.toList()))
            put("child", f.child?.let { JSONObject().put("name", it.name).put("birthMonth", it.birthMonth).put("birthDay", it.birthDay) } ?: JSONObject.NULL)
            put("members", f.members.json { JSONObject().put("id", it.userId).put("name", it.name).put("role", it.role.name).put("voice", it.voice.name) })
        } })
        put("invites", d.invites.json { JSONObject().put("code", it.code).put("familyId", it.familyId).put("role", it.role.name).put("expiresAt", it.expiresAt).put("revoked", it.revoked) })
    }.toString()

    fun decode(raw: String): IdentityData {
        val o = JSONObject(raw)
        check(o.getInt("version") == 1) { "저장 형식을 확인할 수 없어요. 기존 데이터는 보존했어요." }
        val d = IdentityData(o.getJSONArray("accounts").objects { LocalAccount(it.getString("id"), it.getString("email"), it.getString("name"), it.optString("district")) },
            o.getJSONArray("families").objects { f -> FamilyProfile(f.getString("id"), f.getString("name"),
                f.getJSONArray("members").objects { FamilyMember(it.getString("id"), it.getString("name"), FamilyRole.valueOf(it.getString("role")), VoiceStatus.valueOf(it.getString("voice"))) },
                f.optJSONObject("child")?.let { ChildProfile(it.getString("name"), it.getString("birthMonth"), it.optInt("birthDay").takeIf { day -> day in 1..31 }) },
                f.getJSONArray("supplies").strings().toSet(), SetupStep.valueOf(f.getString("step"))) },
            o.getJSONArray("invites").objects { FamilyInvite(it.getString("code"), it.getString("familyId"), FamilyRole.valueOf(it.getString("role")), it.getLong("expiresAt"), it.getBoolean("revoked")) },
            if (o.isNull("activeUserId")) null else o.getString("activeUserId"), o.getLong("resetAvailableAt"))
        check(d.activeUserId == null || d.account != null) { "계정 정보를 읽지 못했어요. 기존 데이터는 보존했어요." }
        d.families.forEach { f ->
            check(f.members.any { it.role == FamilyRole.OWNER })
            f.child?.let { check(IdentityRules.birth(it.birthMonth) != null && it.name.isNotBlank()) }
            check(f.step == SetupStep.CHILD || f.child != null)
        }
        return d
    }
}

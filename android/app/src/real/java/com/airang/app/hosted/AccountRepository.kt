package com.airang.app.hosted

import android.content.Context
import android.net.Uri
import androidx.core.content.edit
import java.security.MessageDigest
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

internal data class Family(val id: String, val name: String, val owner: Boolean)
internal data class Member(val id: String, val name: String, val owner: Boolean)
internal data class Child(val id: String, val name: String, val birthDate: String)
internal data class Supply(val id: String, val name: String, val available: Boolean)
internal data class Settings(val notifications: Boolean, val weekly: Boolean, val locale: String)
internal data class Account(val id: String, val name: String, val email: String, val settings: Settings, val addressAs: String = "", val neighborhood: String = "",val passwordEnabled:Boolean=true,val googleLinked:Boolean=false)
internal data class IssuedInvite(val id: String, val token: String)
internal data class InviteStatus(val id: String, val role: String, val state: String, val expiresAt: String,
    val usedAt: String?, val revokedAt: String?)
internal data class InvitePage(val items: List<InviteStatus>, val nextCursor: String?)

private fun parseInviteStatus(row: JSONObject) = InviteStatus(row.getString("id"), row.getString("role"),
    row.getString("state"), row.getString("expiresAt"), row.textOrNull("usedAt"), row.textOrNull("revokedAt"))
internal data class FamilyDetails(val family: Family, val members: List<Member>, val children: List<Child>, val supplies: List<Supply>, val invite: IssuedInvite? = null)
internal data class AccountData(val me: Account, val families: List<Family>, val selected: FamilyDetails?)

/** Keep the server-issued family selection and replay keys separate for each signed-in user. */
internal class AccountRepository(context: Context, private val api: HostedApi) {
    private val prefs = context.getSharedPreferences("hosted-account-ui", Context.MODE_PRIVATE)

    // Restore the local draft owner even when a cold start cannot reach the profile API.
    fun rememberSessionUser(sessionId: String, user: String) {
        val key = "session-user/$sessionId"
        if (prefs.getString(key, null) != user) prefs.edit { putString(key, user) }
    }

    fun forgetSessionUser(sessionId: String?): String? {
        if (sessionId == null) return null
        val key = "session-user/$sessionId"
        val user = prefs.getString(key, null) ?: return null
        prefs.edit { remove(key) }
        return user
    }

    suspend fun load(userSelection: String? = null): AccountData = coroutineScope {
        val profile = async { JSONObject(api.request("GET", "users/me/profile")) }
        val options = async { JSONObject(api.request("GET", "users/me/settings")) }
        val authMethods = async { JSONObject(api.request("GET", "users/me/auth-methods")) }
        val memberships = async {
            JSONArray(api.request("GET", "families")).rows().map {
                Family(it.getString("id"), it.getString("name"), it.getString("role") == "owner")
            }
        }

        val user = profile.await()
        val userId = user.getString("id")
        val families = memberships.await()
        val preferred = userSelection ?: prefs.getString("family/$userId", null)
        val family = families.find { it.id == preferred } ?: families.firstOrNull()
        val details = family?.let {
            val path = "families/${it.id}"
            val members = async {
                JSONObject(api.request("GET", path)).getJSONArray("members").rows().map { row ->
                    Member(row.getString("userId"), row.getString("displayName"), row.getString("role") == "owner")
                }
            }
            val children = async {
                JSONArray(api.request("GET", "$path/children")).rows().map { row ->
                    Child(row.getString("id"), row.getString("nickname"), row.getString("birthDate"))
                }
            }
            val supplies = async {
                JSONArray(api.request("GET", "$path/supplies")).rows().map { row ->
                    Supply(row.getString("id"), row.getString("name"), row.getBoolean("available"))
                }
            }
            FamilyDetails(it, members.await(), children.await(), supplies.await())
        }
        val settings = options.await()
        val methods = authMethods.await()
        val me = Account(userId, user.getString("displayName"), user.getString("email"),
            Settings(settings.getBoolean("notificationsEnabled"), settings.getBoolean("weeklyReportEnabled"), settings.getString("locale")),
            user.optString("addressAs"), user.optString("neighborhood"), methods.getBoolean("passwordEnabled"), methods.getBoolean("googleLinked"))
        prefs.edit { putString("family/$userId", family?.id) }
        AccountData(me, families, details)
    }

    private suspend fun create(user: String, path: String, payload: JSONObject): JSONObject = withContext(Dispatchers.IO) {
        val hash = MessageDigest.getInstance("SHA-256").digest(payload.toString().toByteArray()).joinToString("") { "%02x".format(it) }
        val slot = "request/$user/$path/$hash"
        val key = prefs.getString(slot, null) ?: UUID.randomUUID().toString().also {
            check(prefs.edit().putString(slot, it).commit())
        }
        val result = try { api.request("POST", path, payload.put("idempotencyKey", key)) }
        catch (e: ApiError) {
            if (e.code == "INVITE_ALREADY_CREATED" || e.code == "IDEMPOTENCY_CONFLICT") prefs.edit { remove(slot) }
            throw e
        }
        prefs.edit { remove(slot) }
        JSONObject(result)
    }
    suspend fun createFamily(me: String, name: String) = create(me, "families", json("name" to name.trim())).getString("id")
    suspend fun join(token: String) = JSONObject(api.request("POST", "invites/accept", json("token" to token.trim()))).getString("familyId")

    suspend fun preview(token: String) = JSONObject(api.request("POST", "invites/preview", json("token" to token.trim())))
    suspend fun invites(family: String, cursor: String?): InvitePage {
        val query = "limit=20" + (cursor?.let { "&cursor=${Uri.encode(it)}" } ?: "")
        val result = JSONObject(api.request("GET", "families/$family/invites?$query"))
        return InvitePage(result.getJSONArray("items").rows().map(::parseInviteStatus), result.textOrNull("nextCursor"))
    }

    suspend fun inviteStatus(family: String, id: String): InviteStatus =
        parseInviteStatus(JSONObject(api.request("GET", "families/$family/invites/$id")))

    suspend fun invite(me: String, family: String, role: String = "member"): IssuedInvite {
        val result = create(me, "families/$family/invites", json("role" to role))
        return IssuedInvite(result.getString("id"), result.getString("token"))
    }

    suspend fun revoke(family: String, id: String) {
        api.request("DELETE", "families/$family/invites/$id")
    }
    suspend fun member(family: String, id: String, owner: Boolean?) {
        val path = "families/$family/members/$id"
        if (owner == null) api.request("DELETE", path)
        else api.request("PATCH", path, json("role" to if (owner) "owner" else "member"))
    }
    suspend fun child(me: String, family: String, id: String?, name: String, date: String) {
        val body = json("nickname" to name.trim(), "birthDate" to date)
        val path = "families/$family/children"
        if (id == null) create(me, path, body) else api.request("PATCH", "$path/$id", body)
    }
    suspend fun supply(me: String, family: String, id: String?, name: String, available: Boolean) {
        val body = json("name" to name.trim(), "available" to available)
        val path = "families/$family/supplies"
        if (id == null) create(me, path, body) else api.request("PATCH", "$path/$id", body)
    }
    suspend fun removeChild(family: String, id: String) = api.request("DELETE", "families/$family/children/$id")
    suspend fun removeSupply(family: String, id: String) = api.request("DELETE", "families/$family/supplies/$id")
    suspend fun profile(name: String) = api.request("PATCH", "users/me", json("displayName" to name.trim()))
    suspend fun profile(name: String, addressAs: String, neighborhood: String) = api.request("PATCH", "users/me/profile", json("displayName" to name.trim(), "addressAs" to addressAs.trim(), "neighborhood" to neighborhood.trim()))
    suspend fun settings(value: Settings) = api.request("PATCH", "users/me/settings",
        json("notificationsEnabled" to value.notifications, "weeklyReportEnabled" to value.weekly, "locale" to value.locale))
}

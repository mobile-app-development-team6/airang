package com.airang.app.hosted
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
class HostedExtendedAuthTest {
 @Test fun registrationSendsActualPolicyChoicesAndGoogleTokenIsExchangedOnlyForAppTokens() = runBlocking {
  val calls=mutableListOf<Pair<String,JSONObject?>>()
  val transport=Transport{_,path,body,bearer->
   assertNull(bearer);calls+=path to body
   if(path=="auth/options") "{\"googleEnabled\":false}" else json("accessToken" to (if(path=="auth/google") "google-app-access" else "email-app-access"),"refreshToken" to "app-refresh","expiresIn" to 900).toString()
  }
  val store=MemorySessions();val api=HostedApi(transport,store)
  val choices=JSONArray().put(json("policyId" to "terms","version" to "v1","accepted" to true)).put(json("policyId" to "marketing","version" to "v1","accepted" to false))
  api.authenticate(" test@example.test ","test-password-only-123","보호자",choices)
  assertEquals("auth/register",calls[0].first);assertEquals("test@example.test",calls[0].second!!.getString("email"));assertFalse(calls[0].second!!.getJSONArray("consents").getJSONObject(1).getBoolean("accepted"))
  api.googleLogin(json("idToken" to "google-id-token","challengeId" to "challenge"))
  assertEquals("google-app-access",store.load()!!.access);assertEquals("app-refresh",store.load()!!.refresh);assertFalse(store.load().toString().contains("google-id-token"))
  api.publicRequest("GET","auth/options");assertEquals("auth/options",calls.last().first)
 }
}

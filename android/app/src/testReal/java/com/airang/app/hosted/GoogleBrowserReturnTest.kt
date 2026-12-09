package com.airang.app.hosted

import com.airang.app.BuildConfig
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test

class GoogleBrowserReturnTest {
    private val state = "a".repeat(43)
    private val host = BuildConfig.GOOGLE_RETURN_HOST
    private val callback = "https://$host/auth/google/return"

    @Test fun acceptsOnlyTheExactReturnWithOneOutcomeAndClientState() {
        assumeTrue(host.isNotEmpty())
        assertEquals(GoogleBrowserReturn(state, "handoff_code-1", null),
            parseGoogleBrowserReturn("$callback?code=handoff_code-1&state=$state"))
        assertEquals(GoogleBrowserReturn(state, null, "access_denied"),
            parseGoogleBrowserReturn("$callback?state=$state&error=access_denied"))
        for (query in listOf("code=sample", "state=$state", "state=$state&state=$state",
            "state=$state&code=one&code=two", "state=$state&code=one&error=access_denied",
            "state=short&code=one", "state=$state&code=%2F", "state=$state&code=", "state=$state&id_token=abc")) {
            assertNull(query, parseGoogleBrowserReturn("$callback?$query"))
        }
    }

    @Test fun returnCannotChangeHostPortPathOrUseFragment() {
        assumeTrue(host.isNotEmpty())
        val query = "?state=$state&code=handoff"
        for (url in listOf("http://$host/auth/google/return", "https://$host.test/auth/google/return",
            "https://$host@elsewhere.invalid/auth/google/return", "https://user@$host/auth/google/return",
            "https://$host:443/auth/google/return", "$callback/", "$callback/../return",
            "https://$host/auth/google/%72eturn")) {
            assertNull(url, parseGoogleBrowserReturn(url + query))
        }
        assertNull(parseGoogleBrowserReturn(callback + query + "#more"))
    }

    @Test fun launchUsesOnlyTheGoogleWebAuthorizationEndpoint() {
        val suffix = "/o/oauth2/v2/auth?client_id=web-client"
        assertTrue(isGoogleAuthorizationUrl("https://accounts.google.com$suffix"))
        for (base in listOf("http://accounts.google.com", "https://accounts.google.com.evil.invalid",
            "https://user@accounts.google.com", "https://accounts.google.com:443")) {
            assertFalse(base, isGoogleAuthorizationUrl(base + suffix))
        }
        assertFalse(isGoogleAuthorizationUrl("https://accounts.google.com/o/oauth2/v2/auth"))
        assertFalse(isGoogleAuthorizationUrl("https://accounts.google.com/other?client_id=x"))
        assertFalse(isGoogleAuthorizationUrl("https://accounts.google.com$suffix#fragment"))
    }
}

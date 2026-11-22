package com.airang.app.hosted

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import androidx.core.net.toUri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import com.airang.app.BuildConfig
import java.net.URI

internal data class GoogleBrowserReturn(val state: String, val code: String?, val error: String?) {
    override fun toString() = "GoogleBrowserReturn(redacted)"
}

private val appState = Regex("[A-Za-z0-9_-]{43}")
private val handoffCode = Regex("[A-Za-z0-9_-]{1,512}")
private val errorName = Regex("[A-Za-z0-9_-]{1,80}")

private fun httpsEndpoint(url: String, host: String, path: String): URI? {
    if (host.isEmpty() || url.length > 8192) return null
    val uri = try { URI(url) } catch (_: java.net.URISyntaxException) { return null }
    return uri.takeIf {
        it.scheme == "https" && it.rawAuthority.equals(host, ignoreCase = true) &&
            it.rawPath == path && it.rawFragment == null && !it.rawQuery.isNullOrEmpty()
    }
}

internal fun isGoogleAuthorizationUrl(url: String) =
    httpsEndpoint(url, "accounts.google.com", "/o/oauth2/v2/auth") != null

internal fun parseGoogleBrowserReturn(url: String): GoogleBrowserReturn? {
    val uri = httpsEndpoint(url, BuildConfig.GOOGLE_RETURN_HOST, "/auth/google/return") ?: return null
    val parts = uri.rawQuery.split('&', limit = 3)
    if (parts.size != 2) return null
    val fields = parts.associate { it.substringBefore('=') to it.substringAfter('=', "") }
    val state = fields["state"]?.takeIf(appState::matches) ?: return null
    val code = fields["code"]?.takeIf(handoffCode::matches)
    val error = fields["error"]?.takeIf(errorName::matches)
    if (code == null && error == null) return null
    return GoogleBrowserReturn(state, code, error)
}

internal fun launchGoogleBrowser(activity: Activity, url: String) {
    if (BuildConfig.GOOGLE_RETURN_HOST.isEmpty() || !isGoogleAuthorizationUrl(url)) {
        throw ApiError(503, "GOOGLE_OAUTH_CONFIGURATION")
    }
    val pm = activity.packageManager
    // Resolve handlers for generic websites, not apps registered specifically for Google's sign-in host.
    val probe = Intent(Intent.ACTION_VIEW, "https://browser-check.invalid/".toUri()).addCategory(Intent.CATEGORY_BROWSABLE)
    val flags = PackageManager.MATCH_DEFAULT_ONLY or PackageManager.GET_RESOLVED_FILTER
    val browsers = pm.queryIntentActivities(probe, flags).filter { info ->
        val filter = info.filter
        filter != null && (0 until filter.countDataAuthorities()).all {
            val authority = filter.getDataAuthority(it)
            authority.host == "*" && authority.port == -1
        }
    }.map { it.activityInfo.packageName }.distinct()
    if (browsers.isEmpty()) throw ApiError(503, "GOOGLE_BROWSER_UNAVAILABLE")
    val preferred = pm.resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo?.packageName
    val choices = if (preferred in browsers) listOf(requireNotNull(preferred)) else browsers
    val target = url.toUri()
    val intents = choices.map { browser ->
        val service = Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION).setPackage(browser)
        val intent = if (pm.resolveService(service, 0) != null)
            CustomTabsIntent.Builder().setShowTitle(true).setEphemeralBrowsingEnabled(true).build().intent
        else Intent(Intent.ACTION_VIEW)
        intent.setData(target).setPackage(browser).addCategory(Intent.CATEGORY_BROWSABLE)
    }
    val launch = if (intents.size == 1) intents.first() else Intent.createChooser(intents.first(), "로그인할 브라우저 선택").apply {
        putExtra(Intent.EXTRA_INITIAL_INTENTS, intents.drop(1).toTypedArray())
    }
    try {
        activity.startActivity(launch)
    } catch (_: ActivityNotFoundException) {
        throw ApiError(503, "GOOGLE_BROWSER_UNAVAILABLE")
    } catch (_: SecurityException) {
        throw ApiError(503, "GOOGLE_BROWSER_UNAVAILABLE")
    }
}

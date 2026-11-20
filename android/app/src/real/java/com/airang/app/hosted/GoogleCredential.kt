package com.airang.app.hosted

import android.app.Activity
import android.content.Intent
import android.provider.Settings
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnsupportedException
import androidx.credentials.exceptions.NoCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.libraries.identity.googleid.GoogleIdTokenParsingException

internal fun addGoogleAccountIntent() = Intent(Settings.ACTION_ADD_ACCOUNT)
    .putExtra(Settings.EXTRA_ACCOUNT_TYPES, arrayOf("com.google"))

internal fun googleCredentialError(error: GetCredentialException): ApiError {
    val code = when {
        error.message?.contains("developer console is not set up correctly", ignoreCase = true) == true ->
            "GOOGLE_OAUTH_CONFIGURATION"
        error is GetCredentialCancellationException -> "GOOGLE_CANCELLED"
        error is NoCredentialException -> "GOOGLE_NO_CREDENTIAL"
        error is GetCredentialInterruptedException -> "GOOGLE_INTERRUPTED"
        error is GetCredentialProviderConfigurationException || error is GetCredentialUnsupportedException ->
            "GOOGLE_PROVIDER_UNAVAILABLE"
        else -> "GOOGLE_CREDENTIAL_FAILED"
    }
    return ApiError(400, code)
}

internal suspend fun googleCredential(activity: Activity, clientId: String, nonce: String): String {
    val option = GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()
    val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
    val credential = try {
        CredentialManager.create(activity).getCredential(activity, request).credential
    } catch (error: GetCredentialException) {
        val failure = googleCredentialError(error)
        if (failure.code != "GOOGLE_CANCELLED") Log.w("AIRANG-Google", failure.code)
        throw failure
    }
    if (credential !is CustomCredential || credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
        throw ApiError(401, "GOOGLE_TOKEN_INVALID")
    }
    return try {
        GoogleIdTokenCredential.createFrom(credential.data).idToken
    } catch (_: GoogleIdTokenParsingException) {
        throw ApiError(401, "GOOGLE_TOKEN_INVALID")
    }
}

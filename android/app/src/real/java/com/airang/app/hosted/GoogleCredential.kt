package com.airang.app.hosted
import android.content.Context
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.CustomCredential
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential

internal suspend fun googleCredential(context:Context,clientId:String,nonce:String):String {
    val option=GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()
    val result=try { CredentialManager.create(context).getCredential(context,GetCredentialRequest.Builder().addCredentialOption(option).build()) }
        catch(_:GetCredentialCancellationException){throw ApiError(400,"GOOGLE_CANCELLED")}
    val credential=result.credential
    if(credential !is CustomCredential || credential.type!=GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)throw ApiError(401,"GOOGLE_TOKEN_INVALID")
    return GoogleIdTokenCredential.createFrom(credential.data).idToken
}

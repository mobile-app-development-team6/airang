package com.airang.app.hosted

import android.provider.Settings
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialInterruptedException
import androidx.credentials.exceptions.GetCredentialProviderConfigurationException
import androidx.credentials.exceptions.GetCredentialUnknownException
import androidx.credentials.exceptions.NoCredentialException
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class GoogleCredentialRecoveryTest {
    @Test fun noCredentialOffersGoogleAccountSetup() {
        assertEquals("GOOGLE_NO_CREDENTIAL", googleCredentialError(NoCredentialException()).code)
        val intent = addGoogleAccountIntent()
        assertEquals(Settings.ACTION_ADD_ACCOUNT, intent.action)
        assertArrayEquals(arrayOf("com.google"), intent.getStringArrayExtra(Settings.EXTRA_ACCOUNT_TYPES))
    }

    @Test fun cancelledInterruptedAndMisconfiguredRequestsGiveDistinctFeedback() {
        assertEquals("GOOGLE_CANCELLED", googleCredentialError(GetCredentialCancellationException()).code)
        assertEquals("GOOGLE_INTERRUPTED", googleCredentialError(GetCredentialInterruptedException()).code)
        assertEquals("GOOGLE_PROVIDER_UNAVAILABLE", googleCredentialError(GetCredentialProviderConfigurationException()).code)
        assertEquals("GOOGLE_OAUTH_CONFIGURATION",
            googleCredentialError(GetCredentialUnknownException("Developer console is not set up correctly.")).code)
        assertEquals("GOOGLE_CREDENTIAL_FAILED", googleCredentialError(GetCredentialUnknownException()).code)
    }
}

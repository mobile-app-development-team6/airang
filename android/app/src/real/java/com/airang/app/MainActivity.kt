package com.airang.app

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModelProvider
import com.airang.app.hosted.HostedAccountApp
import com.airang.app.hosted.HostedAccountModel
import com.airang.app.hosted.parseGoogleBrowserReturn
import com.airang.app.ui.AirangLaunch
import com.airang.app.ui.AirangTheme

class MainActivity : ComponentActivity() {
    private val model by lazy { ViewModelProvider(this)[HostedAccountModel::class.java] }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Dark icons on the light theme, light icons on the dark one; the app paints the bars' background itself.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        acceptGoogleReturn(intent)
        setContent { AirangTheme { AirangLaunch { HostedAccountApp(model) } } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        acceptGoogleReturn(intent)
    }

    // A Google answer arrives in onNewIntent before this, so only a return without an answer is announced.
    override fun onResume() {
        super.onResume()
        model.appShown()
    }

    private fun acceptGoogleReturn(incoming: Intent) {
        if (incoming.action != Intent.ACTION_VIEW) return
        val link = incoming.dataString
        // A return is a one-time event. Relaunching the task from Recents must not replay it.
        setIntent(Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN))
        if (incoming.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0 || link == null) return
        parseGoogleBrowserReturn(link)?.let(model::onGoogleBrowserReturn)
    }
}

package com.airang.app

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
import com.airang.app.ui.AirangLaunch
import com.airang.app.ui.AirangTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The app always draws a light screen. Without a fixed light style a phone in dark mode
        // paints white status-bar icons on that white background and the clock disappears.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
        )
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val model = ViewModelProvider(this)[HostedAccountModel::class.java]
        setContent { AirangTheme { AirangLaunch { HostedAccountApp(model) } } }
    }
}

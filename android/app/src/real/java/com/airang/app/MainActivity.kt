package com.airang.app

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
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
        enableEdgeToEdge()
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val model = ViewModelProvider(this)[HostedAccountModel::class.java]
        setContent { AirangTheme { AirangLaunch { HostedAccountApp(model) } } }
    }
}

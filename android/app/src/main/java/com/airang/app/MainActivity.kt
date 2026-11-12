package com.airang.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.ViewModelProvider
import com.airang.app.ui.AirangLaunch
import com.airang.app.ui.AirangApp
import com.airang.app.ui.AirangTheme

class MainActivity : ComponentActivity() {
    private lateinit var model: AirangViewModel
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        model = ViewModelProvider(this)[AirangViewModel::class.java]
        setContent { AirangTheme { AirangLaunch { AirangApp(model) } } }
    }
    override fun onStop() {
        if (::model.isInitialized && BuildConfig.MOCK_MODE) model.checkpoint()
        super.onStop()
    }
}

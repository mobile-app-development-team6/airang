package com.airang.app.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private data class PhotoState(val loading: Boolean = true, val bitmap: Bitmap? = null)

@Composable fun LocalPhoto(uri: String) {
    val resolver = LocalContext.current.contentResolver
    key(uri) {
        val state by produceState(PhotoState(), uri) {
            val image = withContext(Dispatchers.IO) {
                runCatching {
                    val parsed = Uri.parse(uri)
                    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    resolver.openInputStream(parsed)?.use { BitmapFactory.decodeStream(it, null, options) }
                    check(options.outWidth > 0 && options.outHeight > 0)
                    options.inSampleSize = (maxOf(options.outWidth, options.outHeight) / 1200).coerceAtLeast(1)
                    options.inJustDecodeBounds = false
                    resolver.openInputStream(parsed)?.use { BitmapFactory.decodeStream(it, null, options) }
                }.getOrNull()
            }
            value = PhotoState(loading = false, bitmap = image)
        }
        when {
            state.loading -> AText("사진을 불러오고 있어요.", 12, color = AirangColors.Muted)
            state.bitmap != null -> Image(state.bitmap!!.asImageBitmap(), "기록에 첨부한 사진",
                Modifier.fillMaxWidth().heightIn(max = 240.dp).clip(RoundedCornerShape(16.dp)))
            else -> AText("사진을 불러올 수 없어요. 기록 내용은 그대로 남아 있어요.", 12, color = AirangColors.Muted)
        }
    }
}

package com.airang.app.ui

import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Picture
import android.graphics.RectF
import android.util.LruCache
import com.caverock.androidsvg.SVG
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal data class SvgImageKey(val file: String, val width: Int, val height: Int)

/** Runtime render cache only: source SVGs and their geometry remain untouched. */
internal object SvgPictures {
    private val pictures = LruCache<String, Picture>(64)
    private val images = object : LruCache<SvgImageKey, Bitmap>(8 * 1024 * 1024) {
        override fun sizeOf(key: SvgImageKey, value: Bitmap) = value.allocationByteCount
    }
    private val loading = Mutex()

    fun cached(key: SvgImageKey): Bitmap? = images.get(key)

    suspend fun load(assets: AssetManager, key: SvgImageKey): Bitmap = withContext(Dispatchers.IO) {
        cached(key) ?: loading.withLock {
            cached(key) ?: run {
                val picture = pictures.get(key.file) ?: SVG.getFromAsset(assets, "figma/${key.file}.svg")
                    .renderToPicture().also { pictures.put(key.file, it) }
                val ratio = minOf(key.width.toFloat() / picture.width, key.height.toFloat() / picture.height)
                val width = (picture.width * ratio).toInt().coerceAtLeast(1)
                val height = (picture.height * ratio).toInt().coerceAtLeast(1)
                // Rasterize once at the requested physical pixel size. Animating
                // the image layer no longer replays every SVG path and gradient.
                Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888).also { image ->
                    Canvas(image).drawPicture(picture, RectF(0f, 0f, width.toFloat(), height.toFloat()))
                    images.put(key, image)
                }
            }
        }
    }
}

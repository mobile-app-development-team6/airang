package com.airang.app.ui

import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Picture
import android.graphics.RectF
import android.util.LruCache
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import com.caverock.androidsvg.SVG
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

internal data class SvgImageKey(val file: String, val width: Int, val height: Int, val dark: Boolean = false)

// Line and tab icons are drawn for a white page. On the dark theme their strokes take the dark palette's
// colours, and the details that were cut out in white take the colour of the bar they sit on.
private val lineIcon = Regex("(hm01|hm02|rc01)_icon_(home|play|record|user|chevron|down)|my_icon_user|my_tab_record|pl0[12]_icon_(back|bookmark|down1?)")
private fun hex(color: Color) = "#%06X".format(color.toArgb() and 0xFFFFFF)
private val darkIconColors by lazy {
    mapOf("#252331" to DarkPalette.ink, "#625D70" to DarkPalette.secondary, "#85818F" to DarkPalette.muted,
        "#B4AEBD" to DarkPalette.muted, "#F6F4F8" to DarkPalette.surface, "#EDE6FF" to DarkPalette.surface,
        "#8061D6" to DarkPalette.primary, "#7C60D9" to DarkPalette.primary).mapValues { hex(it.value) }
}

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
                val recolor = key.dark && lineIcon.matches(key.file)
                val name = if (recolor) "${key.file}@dark" else key.file
                val picture = pictures.get(name) ?: (if (!recolor) SVG.getFromAsset(assets, "figma/${key.file}.svg") else {
                    val source = assets.open("figma/${key.file}.svg").bufferedReader().use { it.readText() }
                    SVG.getFromString(darkIconColors.entries.fold(source) { text, (from, to) -> text.replace(from, to, ignoreCase = true) })
                }).renderToPicture().also { pictures.put(name, it) }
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

package com.airang.app.ui

import android.os.Build
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.text.intl.LocaleList
import androidx.compose.ui.text.style.LineBreak

/** An invisible character that forbids a line break on both of its sides (U+2060). */
internal const val WordJoiner = '⁠'

// Phrase breaking only applies to text marked as Korean, and the device language may be anything.
internal val KoreanLocale = LocaleList("ko-KR")

/** Running text: break between words, never inside one. Takes effect from Android 13. */
internal val BodyLineBreak = LineBreak(LineBreak.Strategy.HighQuality, LineBreak.Strictness.Default, LineBreak.WordBreak.Phrase)

/** Titles and centred text: the same, with lines of similar length so two-line titles do not leave one word alone. */
internal val TitleLineBreak = LineBreak(LineBreak.Strategy.Balanced, LineBreak.Strictness.Default, LineBreak.WordBreak.Phrase)

/** Editable text: re-balancing whole paragraphs on every key press would make the caret jump. */
internal val FieldLineBreak = LineBreak(LineBreak.Strategy.Simple, LineBreak.Strictness.Default, LineBreak.WordBreak.Phrase)

/**
 * True where the platform cannot keep Korean words whole (before Android 13), so [keepWordsTogether] has to.
 * A test can provide either value to exercise both paths on one device.
 */
internal val LocalJoinsWords = staticCompositionLocalOf { Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU }

private fun Char.isHangul() = this in '가'..'힣' || this in 'ㄱ'..'ㆎ'
private fun Char.separates() = isWhitespace() || this == '​'
private fun Char.attachesToPrevious() = when (Character.getType(this)) {
    Character.NON_SPACING_MARK.toInt(), Character.ENCLOSING_MARK.toInt(), Character.COMBINING_SPACING_MARK.toInt() -> true
    else -> this == '‍' || this in '︀'..'️'
}

/** How many characters a glued word may have at this text size, so that it still fits a narrow phone line. */
internal fun longestGluedWord(size: Int, fontScale: Float) = (272f / (size * fontScale)).toInt().coerceIn(4, 16)

/**
 * The line breaker may break between any two Hangul syllables. This glues the characters of each Korean word
 * with [WordJoiner] so that lines break at spaces only. A word longer than [longest] is left as it is:
 * glued, it could be wider than its line. The result is for drawing only; what is announced stays [text].
 */
internal fun keepWordsTogether(text: String, longest: Int = 12): String {
    if (text.none { it.isHangul() }) return text
    val out = StringBuilder(text.length * 2)
    var start = 0
    while (start < text.length) {
        var end = start
        while (end < text.length && !text[end].separates()) end++
        if (end - start in 2..longest) {
            for (i in start until end) {
                out.append(text[i])
                if (i + 1 < end && (text[i].isHangul() || text[i + 1].isHangul()) &&
                    !text[i].isHighSurrogate() && !text[i + 1].attachesToPrevious()) out.append(WordJoiner)
            }
        } else out.append(text, start, end)
        while (end < text.length && text[end].separates()) out.append(text[end++])
        start = end
    }
    return out.toString()
}

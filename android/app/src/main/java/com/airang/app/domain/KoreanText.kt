package com.airang.app.domain

private const val unknownParticle = "을(를)"
private val digitsWithFinalConsonant = setOf('0', '1', '3', '6', '7', '8')

/**
 * The object particle for a user-entered name: "색연필" takes 을, "물티슈" takes 를.
 * A name that ends in something other than Hangul or a digit cannot be decided, so both forms are shown.
 */
fun objectParticle(word: String): String {
    val last = word.trim().lastOrNull() ?: return unknownParticle
    return when {
        last in '가'..'힣' -> if ((last - '가') % 28 == 0) "를" else "을"
        last.isDigit() -> if (last in digitsWithFinalConsonant) "을" else "를"
        else -> unknownParticle
    }
}

/** "물티슈를", "색연필을". */
fun String.withObjectParticle() = trim() + objectParticle(this)

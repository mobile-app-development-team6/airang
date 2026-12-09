@file:OptIn(androidx.compose.ui.text.ExperimentalTextApi::class)

package com.airang.app.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.*
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.*
import com.airang.app.R

object AirangSpacing {
    val Xs = 4.dp
    val Sm = 8.dp
    val Md = 12.dp
    val Lg = 16.dp
    val Xl = 20.dp
    val Screen = 24.dp
}

private val Noto = FontFamily(
    Font(R.font.noto_sans_kr, FontWeight.Normal, variationSettings = FontVariation.Settings(FontVariation.weight(400))),
    Font(R.font.noto_sans_kr, FontWeight.Medium, variationSettings = FontVariation.Settings(FontVariation.weight(500))),
    Font(R.font.noto_sans_kr, FontWeight.Bold, variationSettings = FontVariation.Settings(FontVariation.weight(700)))
)

/** Follows the system's dark setting unless [dark] says otherwise. */
@Composable fun AirangTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    val palette = if (dark) DarkPalette else LightPalette
    CompositionLocalProvider(LocalAirangPalette provides palette) {
        MaterialTheme(colorScheme = palette.materialScheme(), typography = Typography(bodyLarge = TextStyle(fontFamily = Noto))) {
            ProvideAirangMotion(content)
        }
    }
}

@Composable fun AText(text: String, size: Int = 14, bold: Boolean = false, color: Color = AirangColors.Ink,
    modifier: Modifier = Modifier, align: TextAlign? = null, lineHeight: Int = (size * 1.5).toInt()) {
    val style = TextStyle(fontFamily = Noto,
        fontSize = size.sp, lineHeight = lineHeight.sp, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        letterSpacing = (-size * .015).sp, platformStyle = PlatformTextStyle(includeFontPadding = false),
        localeList = KoreanLocale, lineBreak = if ((bold && size >= 17) || align == TextAlign.Center) TitleLineBreak else BodyLineBreak)
    if (!LocalJoinsWords.current) { Text(text, modifier, color = color, textAlign = align, style = style); return }
    // Draw the glued copy, but keep announcing and matching the text as written.
    val glued = keepWordsTogether(text, longestGluedWord(size, LocalDensity.current.fontScale))
    Text(glued, if (glued == text) modifier else modifier.semantics { this.text = AnnotatedString(text) },
        color = color, textAlign = align, style = style)
}

/** The style of typed text. Fields get the platform's word breaking only: gluing would change what is edited. */
internal fun fieldTextStyle(size: Int, color: Color) = TextStyle(fontFamily = Noto, fontSize = size.sp, color = color,
    localeList = KoreanLocale, lineBreak = FieldLineBreak)

/** Render untouched Figma SVGs; fit their original aspect ratio into the design's illustration slot. */
@Composable fun SvgAsset(file: String, size: Dp, modifier: Modifier = Modifier, description: String? = null, height: Dp = size) {
    val assets = LocalContext.current.applicationContext.assets
    val dark = LocalAirangPalette.current.dark
    val request = with(LocalDensity.current) { SvgImageKey(file, size.roundToPx().coerceAtLeast(1), height.roundToPx().coerceAtLeast(1), dark) }
    // Keep the layout slot while loading off the UI thread. Key the entire request
    // so changing an icon never displays the previous file's in-flight result.
    key(request) {
        val picture by produceState(SvgPictures.cached(request)?.asImageBitmap(), assets, request) {
            value = SvgPictures.load(assets, request).asImageBitmap()
        }
        Canvas(modifier.size(size, height).then(if (description != null) Modifier.semantics { contentDescription = description } else Modifier)) {
            picture?.let { image ->
                val ratio = minOf(this.size.width / image.width, this.size.height / image.height)
                val w = (image.width * ratio).toInt().coerceAtLeast(1)
                val h = (image.height * ratio).toInt().coerceAtLeast(1)
                drawImage(image, dstOffset = IntOffset(((this.size.width-w)/2).toInt(), ((this.size.height-h)/2).toInt()),
                    dstSize = IntSize(w, h), filterQuality = FilterQuality.Low)
            }
        }
    }
}

// Export each placed instance's illustration layer: master SVGs are 24px and their
// unscaled stroke widths do not match Figma's resized instances.
fun illustration(name: String, size: Dp = 40.dp): String = when (name) {
    "smile" -> "smile_44"
    "book" -> when (size) { 34.dp -> "book_34"; 40.dp -> "hm02_airang_ui_icon_book"; else -> "book_44" }
    "pin" -> if (size == 34.dp) "pin_34" else "hm02_airang_ui_icon_pin"
    "record" -> when (size) { 34.dp -> "record_34"; 128.dp -> "record_128"; else -> "record_104" }
    else -> when (size) { 34.dp -> "play_34"; 72.dp -> "play_72"; 80.dp -> "play_80"; 88.dp -> "play_88"; else -> "play_40" }
}

/**
 * [arrow] says the button moves to another screen. The filled button shows it by default as in the design;
 * the soft secondary button shows it only on request, in its own colour, because the white arrow is invisible there.
 * A disabled secondary button is greyed like a disabled filled one, so it cannot be mistaken for an active one.
 */
@Composable fun PrimaryButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    enabled: Boolean = true, loading: Boolean = false, secondary: Boolean = false, tag: String = label,
    arrow: Boolean = !secondary) {
    val shape = RoundedCornerShape(12.dp)
    val interaction = remember { MutableInteractionSource() }
    val background = when { loading -> Brush.linearGradient(listOf(AirangColors.Soft, AirangColors.Soft))
        !enabled -> Brush.linearGradient(listOf(AirangColors.Line, AirangColors.Line))
        secondary -> Brush.linearGradient(listOf(AirangColors.Soft, AirangColors.Soft)); else -> AirangColors.Button }
    val content = when { loading -> AirangColors.Primary; !enabled -> AirangColors.Muted
        secondary -> AirangColors.Primary; else -> AirangColors.OnPrimary }
    Row(modifier.fillMaxWidth().heightIn(min = 48.dp).pressFeedback(interaction).clip(shape).background(background)
        .clickable(interactionSource = interaction, indication = LocalIndication.current,
            enabled = enabled && !loading, role = Role.Button, onClick = onClick).testTag(tag)
        .semantics { if (!enabled || loading) disabled() }.padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        if (loading) { CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp); Spacer(Modifier.width(8.dp)) }
        AText(label, 14, true, content, Modifier.weight(1f, fill = false), TextAlign.Center)
        if (arrow && enabled && !loading) {
            Spacer(Modifier.width(8.dp))
            if (secondary) AText("→", 14, true, content, Modifier.clearAndSetSemantics {})
            else SvgAsset("hm01_icon_arrow", 18.dp)
        }
    }
}

/** A text link for a secondary route such as "forgot password". Keeps a 48dp touch target. */
@Composable fun LinkButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, tag: String = label) {
    Box(modifier.heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick).testTag(tag)
        .semantics { if (!enabled) disabled() }.padding(horizontal = 12.dp, vertical = 12.dp), contentAlignment = Alignment.Center) {
        AText(label, 14, true, if (enabled) AirangColors.Primary else AirangColors.Muted, align = TextAlign.Center)
    }
}

/**
 * Keeps the display awake while [active], for work that outlasts the screen timeout without a touch:
 * recording a voice sample or listening to a story. [lingerMillis] bridges short pauses between sentences,
 * because a display whose timeout already passed turns off the moment the flag is cleared.
 */
@Composable fun KeepScreenOn(active: Boolean, lingerMillis: Long = 0) {
    val view = androidx.compose.ui.platform.LocalView.current
    var awake by remember { mutableStateOf(false) }
    LaunchedEffect(active) {
        if (active) awake = true
        else { if (awake && lingerMillis > 0) kotlinx.coroutines.delay(lingerMillis); awake = false }
    }
    DisposableEffect(view, awake) {
        // Read once: by the time this effect is disposed the state already holds the next value.
        val held = awake
        if (held) view.keepScreenOn = true
        onDispose { if (held) view.keepScreenOn = false }
    }
}

/**
 * Holds the display in the orientation it has now while [active]. A parent reads aloud for up to two minutes with
 * the phone in hand, and a tilt would re-flow the page under their eyes. Large screens may ignore the request,
 * so whatever runs meanwhile still has to survive a configuration change.
 */
@Composable fun LockOrientation(active: Boolean) {
    val activity = androidx.activity.compose.LocalActivity.current
    DisposableEffect(activity, active) {
        if (activity == null || !active) return@DisposableEffect onDispose {}
        val before = activity.requestedOrientation
        activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_LOCKED
        onDispose { activity.requestedOrientation = before }
    }
}

/**
 * A button keeps its place while its meaning changes from one screen to the next.
 * Returns a check that is false for a moment after [screen] appears, so a second tap meant for the
 * previous screen does not act on this one. Used only where that second tap would do something
 * the person did not ask for (end a play, start voice generation, end a recording).
 */
@Composable fun rememberSettled(screen: Any?, enabled: Boolean = true, afterMillis: Long = 450): () -> Boolean {
    var settled by remember(screen) { mutableStateOf(false) }
    LaunchedEffect(screen) {
        kotlinx.coroutines.delay(afterMillis)
        settled = true
    }
    return { !enabled || settled }
}

@Composable fun WhiteCard(modifier: Modifier = Modifier, onClick: (() -> Unit)? = null,
    padding: Dp = 16.dp, content: @Composable ColumnScope.() -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    RevealOnScroll(modifier) {
        Column(Modifier.fillMaxWidth().then(if (onClick != null) Modifier.pressFeedback(interaction) else Modifier).clip(RoundedCornerShape(20.dp)).background(AirangColors.Surface)
            .then(if (onClick != null) Modifier.clickable(interactionSource = interaction, indication = LocalIndication.current, role = Role.Button, onClick = onClick) else Modifier)
            .padding(padding), verticalArrangement = Arrangement.spacedBy(AirangSpacing.Sm), content = content)
    }
}

@Composable fun Notice(title: String, body: String, modifier: Modifier = Modifier, background: Color = AirangColors.Soft) {
    RevealOnScroll(modifier) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp)).background(background).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(AirangSpacing.Sm)) {
            AText(title, 14, true); AText(body, 12, color = AirangColors.Secondary)
        }
    }
}

@Composable fun Intro(title: String, subtitle: String, eyebrow: String? = null, size: Int = 24) {
    RevealOnScroll {
        Column(verticalArrangement = Arrangement.spacedBy(AirangSpacing.Xs)) {
            eyebrow?.let { AText(it, 12, true, AirangColors.Primary) }
            AText(title, size, true); AText(subtitle, 14, color = AirangColors.Secondary)
        }
    }
}

@Composable fun Feature(title: String, subtitle: String, icon: String, iconSize: Dp = 80.dp, celebrate: Boolean = false, assetFile: String? = null, background: Brush = AirangColors.Feature, titleColor: Color = AirangColors.Ink) {
    RevealOnScroll(delayMillis = 60, emphasize = celebrate) {
        Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(background).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(AirangSpacing.Md)) {
            SvgAsset(assetFile ?: illustration(icon, iconSize), iconSize)
            AText(title, 18, true, color = titleColor, align = TextAlign.Center)
            AText(subtitle, 12, color = AirangColors.Secondary, align = TextAlign.Center)
        }
    }
}

@Composable fun ContentRow(title: String, body: String, meta: String, icon: String, onClick: (() -> Unit)? = null,
    illustrationFile: String? = null, large: Boolean = false, chevron: Boolean = false) {
    WhiteCard(onClick = onClick) {
        Row(horizontalArrangement = Arrangement.spacedBy(AirangSpacing.Md), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(if (large) 64.dp else 56.dp).clip(RoundedCornerShape(16.dp))
                .background(if (large && icon == "smile") AirangColors.Mint else if (large && icon == "book") AirangColors.Peach else AirangColors.Soft), contentAlignment = Alignment.Center) {
                val iconSize = if (large) 44.dp else 40.dp
                SvgAsset(illustrationFile ?: illustration(icon, iconSize), iconSize)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(AirangSpacing.Xs)) {
                AText(title, 14, true); AText(body, 12, color = AirangColors.Secondary)
                AText(meta, 11, color = if (large) AirangColors.Green else AirangColors.Muted)
            }
            if (chevron) SvgAsset("hm01_icon_chevron", 14.dp)
        }
    }
}

@Composable fun Choices(options: List<String>, selected: String?, onSelect: ((String) -> Unit)? = null, label: String? = null) {
    val motionEnabled = LocalAirangMotionEnabled.current
    RevealOnScroll {
        Column(verticalArrangement = Arrangement.spacedBy(AirangSpacing.Sm)) {
            label?.let { AText(it, 14, true) }
            Row(Modifier.fillMaxWidth().then(if (onSelect != null) Modifier.selectableGroup() else Modifier), horizontalArrangement = Arrangement.spacedBy(AirangSpacing.Sm)) {
                options.forEach { option ->
                    val active = selected == option
                    val targetColor = if (active) AirangColors.Soft else AirangColors.Surface
                    val background by animateColorAsState(targetColor, tween(if (motionEnabled) AirangMotion.FeedbackMillis else 0), label = "selection")
                    Box(Modifier.weight(1f).heightIn(min = 44.dp).clip(RoundedCornerShape(12.dp)).background(if (motionEnabled) background else targetColor)
                        .then(if (onSelect != null) Modifier.clickable(role = Role.RadioButton) { onSelect(option) }.semantics { this.selected = active } else Modifier)
                        .padding(horizontal = 8.dp, vertical = 12.dp), contentAlignment = Alignment.Center) {
                        AText((if (active) "✓ " else "") + option, 12, active,
                            if (active) AirangColors.Primary else AirangColors.Secondary, align = TextAlign.Center)
                    }
                }
            }
        }
    }
}

@Composable fun AirangField(label: String, value: String, onChange: (String) -> Unit, helper: String,
    numeric: Boolean = false, enabled: Boolean = true, error: Boolean = false, tag: String = label,
    singleLine: Boolean = numeric, keyboardType: KeyboardType = if (numeric) KeyboardType.Number else KeyboardType.Text,
    placeholder: String = "", transformation: VisualTransformation = VisualTransformation.None, trailing: (@Composable () -> Unit)? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(AirangSpacing.Sm)) {
        AText(label, 14, true)
        // The visible label is a separate text, so a screen reader would announce only "edit box" without this.
        OutlinedTextField(value, onChange, Modifier.fillMaxWidth().testTag(tag).semantics { contentDescription = label }, enabled = enabled,
            textStyle = fieldTextStyle(14, AirangColors.Secondary),
            shape = RoundedCornerShape(12.dp), singleLine = singleLine, minLines = 1, maxLines = if (singleLine) 1 else 6,
            visualTransformation = transformation, trailingIcon = trailing,
            placeholder = if (placeholder.isEmpty()) null else ({ AText(placeholder, 14, color = AirangColors.Muted) }),
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            isError = error, suffix = if (numeric) ({ AText("분", 14, color = AirangColors.Muted) }) else null,
            colors = fieldColors())
        AText(helper, 11, color = if (error) AirangColors.Error else AirangColors.Muted)
    }
}

/** One look for every text field: a surface-coloured box with a hairline that turns purple when focused. */
@Composable internal fun fieldColors() = OutlinedTextFieldDefaults.colors(
    focusedContainerColor = AirangColors.Surface, unfocusedContainerColor = AirangColors.Surface,
    unfocusedBorderColor = AirangColors.Line, focusedBorderColor = AirangColors.Primary)

/**
 * A decision that has to interrupt. Uses the card surface, the card radius and [DialogButton]s,
 * so a dialog reads as part of the app in both themes instead of a stock system box.
 */
@Composable fun AirangDialog(title: String, onDismiss: () -> Unit, confirm: @Composable () -> Unit,
    dismiss: (@Composable () -> Unit)? = null, titleSize: Int = 20, text: (@Composable () -> Unit)? = null) {
    AlertDialog(onDismissRequest = onDismiss, title = { AText(title, titleSize, true) }, text = text,
        confirmButton = confirm, dismissButton = dismiss, shape = RoundedCornerShape(24.dp),
        containerColor = AirangColors.Surface, tonalElevation = 0.dp)
}

/** The answer a dialog proposes is purple and bold; the way out is quieter. */
@Composable fun DialogButton(label: String, onClick: () -> Unit, modifier: Modifier = Modifier,
    primary: Boolean = false, enabled: Boolean = true) {
    TextButton(onClick, modifier, enabled) {
        AText(label, 14, primary, if (!enabled) AirangColors.Muted else if (primary) AirangColors.Primary else AirangColors.Secondary)
    }
}

@Composable fun SkeletonRows() {
    Column(verticalArrangement = Arrangement.spacedBy(AirangSpacing.Lg), modifier = Modifier.semantics { contentDescription = "불러오는 중" }) {
        repeat(3) { WhiteCard {
            listOf(.3f, .85f, .45f).forEach { fraction ->
                Box(Modifier.fillMaxWidth(fraction).height(12.dp).clip(RoundedCornerShape(6.dp)).background(AirangColors.Line))
            }
        } }
    }
}

@Composable fun ErrorNotice(message: String, retry: () -> Unit) = ErrorNotice(message, "잠시 연결이 어려워요", retry)

/** Use this form with its own [title] when the cause is known not to be the connection. */
@Composable fun ErrorNotice(message: String, title: String, retry: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(AirangSpacing.Md)) {
        Notice(title, message, Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        PrimaryButton("다시 시도", retry, secondary = true)
    }
}

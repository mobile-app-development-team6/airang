package com.airang.app.ui

import android.app.DatePickerDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val activityDayFormat = DateTimeFormatter.ofPattern("yyyy년 MM월 dd일")

@Composable
internal fun ActivityDateField(
    label: String,
    date: LocalDate,
    latest: LocalDate,
    enabled: Boolean,
    onDate: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
    /** The first day that can be chosen, such as the child's birthday. Earlier days are greyed out in the picker. */
    earliest: LocalDate? = null,
) {
    val context = LocalContext.current
    var choosing by rememberSaveable { mutableStateOf(false) }
    val select by rememberUpdatedState(onDate)

    AText(label, 14, true)
    WhiteCard(modifier = modifier, onClick = if (enabled) ({ choosing = true }) else null) {
        AText(date.format(activityDayFormat), color = AirangColors.Secondary)
    }

    if (choosing && enabled) {
        DisposableEffect(context, latest, earliest) {
            val dialog = DatePickerDialog(context, { _, year, month, day ->
                select(LocalDate.of(year, month + 1, day))
            }, date.year, date.monthValue - 1, date.dayOfMonth)
            // The native picker interprets its epoch bound in the device time zone.
            dialog.datePicker.maxDate = latest.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
            earliest?.takeIf { it <= latest }?.let {
                dialog.datePicker.minDate = it.atStartOfDay(ZoneId.systemDefault()).toInstant().toEpochMilli()
            }
            dialog.setOnDismissListener { choosing = false }
            dialog.show()
            onDispose {
                dialog.setOnDismissListener(null)
                dialog.dismiss()
            }
        }
    }
}

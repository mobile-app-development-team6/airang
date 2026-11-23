package com.airang.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.airang.app.R

@Composable internal fun FavoriteToggle(selected: Boolean, familyPlace: Boolean = false,
    enabled: Boolean = true, onToggle: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    val tint = if (enabled) AirangColors.Primary else AirangColors.Muted
    val label = if (familyPlace) {
        if (selected) "가족이 찜했어요" else "가족과 함께 찜하기"
    } else {
        if (selected) "찜했어요" else "찜하기"
    }
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(shape)
        .background(if (selected) AirangColors.Soft else AirangColors.Surface)
        .border(1.dp, if (selected) tint else AirangColors.Line, shape)
        .toggleable(value = selected, enabled = enabled, role = Role.Checkbox, onValueChange = { onToggle() })
        .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(painterResource(if (selected) R.drawable.ic_favorite_filled else R.drawable.ic_favorite_outline),
            contentDescription = null, modifier = Modifier.size(20.dp), tint = tint)
        AText(label, 14, bold = true, color = tint)
    }
}

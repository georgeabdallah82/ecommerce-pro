package com.yallahaul.admin.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp

/**
 * "Confirm it's you" before a refund: the account password or a code from the 2-step app (or a backup code).
 * The same check as the website's (app/api/admin/reauth); it lasts a few minutes. Nothing is kept on the phone.
 */
@Composable
fun ConfirmIdentityDialog(
    busy: Boolean,
    error: String?,
    onConfirm: (secret: String, isCode: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var useCode by rememberSaveable { mutableStateOf(true) }
    var value by rememberSaveable { mutableStateOf("") }
    val ready = value.isNotBlank() && !busy
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        title = { Text("Confirm it's you") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text("Refunds need a quick check. Enter a code from your 2-step app, or your password.", style = MaterialTheme.typography.bodyMedium)
                SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                    SegmentedButton(selected = useCode, onClick = { useCode = true; value = "" }, shape = SegmentedButtonDefaults.itemShape(0, 2)) { Text("2-step code") }
                    SegmentedButton(selected = !useCode, onClick = { useCode = false; value = "" }, shape = SegmentedButtonDefaults.itemShape(1, 2)) { Text("Password") }
                }
                OutlinedTextField(
                    value = value,
                    onValueChange = { value = it.take(if (useCode) 40 else 128) },
                    label = { Text(if (useCode) "Code" else "Password") },
                    singleLine = true,
                    enabled = !busy,
                    isError = error != null,
                    supportingText = error?.let { { Text(it) } },
                    visualTransformation = if (useCode) androidx.compose.ui.text.input.VisualTransformation.None else PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = if (useCode) KeyboardType.NumberPassword else KeyboardType.Password),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = { Button(onClick = { onConfirm(value, useCode) }, enabled = ready) { Text(if (busy) "Checking…" else "Confirm") } },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel") } },
    )
}

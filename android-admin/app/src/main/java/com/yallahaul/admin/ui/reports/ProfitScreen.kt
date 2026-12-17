package com.yallahaul.admin.ui.reports

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AdSpendRequest
import com.yallahaul.admin.core.model.ExpenseRequest
import com.yallahaul.admin.core.model.ProfitResponse
import com.yallahaul.admin.core.model.cents
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MetricTile
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RangeChoice
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.TileRow
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.components.percent
import java.time.LocalDate

// Reports > Profit (app/api/admin/reports/profit, lib/profit.ts): the same figures as the website. Running costs and ad
// spend can be added and removed by people who manage settings (the server checks settings.manage).

@Composable
fun ProfitScreen(onBack: () -> Unit, vm: ProfitViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val days by vm.days.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    var addExpense by remember { mutableStateOf(false) }
    var addAds by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Pair<String, () -> Unit>?>(null) }
    AdminScreen("Profit", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { data ->
            val r = data.report
            val c = r.currency
            item { RangeChoice(days, vm::setDays) }
            item {
                ConstrainedColumn {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        TileRow { m ->
                            MetricTile("Profit collected", Money.format(r.profit.collectedSoFar.cents(), c, compact = true), m, caption = "From money already received")
                            MetricTile("If all is paid", Money.format(r.profit.ifUnpaidCollected.cents(), c, compact = true), m, caption = "Once open orders are paid")
                        }
                    }
                }
            }
            if (r.estimated || data.truncated) item {
                ConstrainedColumn {
                    SectionCard {
                        Pill("Estimate", Tone.Warning)
                        r.missing.forEach { MutedText("• $it") }
                        if (data.truncated) MutedText("• This period has more orders than the report reads. Choose a shorter period.")
                    }
                }
            }
            item { ConstrainedColumn { SalesCard(data) } }
            item { ConstrainedColumn { CostsCard(data) } }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Running costs", action = { if (data.canEdit) IconButton(onClick = { addExpense = true }, enabled = !busy) { Icon(Icons.Rounded.Add, "Add a cost") } }) {
                        if (data.expenseList.isEmpty()) MutedText(if (data.canEdit) "Rent, salaries, subscriptions: add them so profit counts them." else "None entered.")
                        data.expenseList.forEach { e ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
                                    Text(e.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
                                    MutedText(Money.format(e.amount, e.currency) + (if (e.monthly) " a month, from ${Dates.dayLabel(e.startsOn)}" + (e.endsOn?.let { " to ${Dates.dayLabel(it)}" } ?: "") else " once, ${Dates.dayLabel(e.startsOn)}"))
                                }
                                if (data.canEdit && e.monthly && e.endsOn == null) TextButton(onClick = { confirm = "Stop \"${e.name}\" from today? Past months keep counting." to { vm.stopExpense(e.id, LocalDate.now().toString()) } }, enabled = !busy) { Text("Stop") }
                                if (data.canEdit) IconButton(onClick = { confirm = "Remove \"${e.name}\"? It will no longer count at all, also in past months." to { vm.deleteExpense(e.id) } }, enabled = !busy) { Icon(Icons.Outlined.Delete, "Remove") }
                            }
                        }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Ad spend", action = { if (data.canEdit) IconButton(onClick = { addAds = true }, enabled = !busy) { Icon(Icons.Rounded.Add, "Add ad spend") } }) {
                        r.adSpend.byPlatform.forEach { LabeledValue(it.platform, Money.format(it.total.cents(), c)) }
                        if (r.adSpend.byPlatform.isNotEmpty()) HorizontalDivider(Modifier.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        if (data.adSpend.isEmpty()) MutedText("No ad spend in these days.")
                        data.adSpend.take(30).forEach { a ->
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text("${Dates.dayLabel(a.date)} · ${a.platform}", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                                Text(Money.format(a.amount, a.currency))
                                if (data.canEdit) IconButton(onClick = { confirm = "Remove ${a.platform} spend on ${Dates.dayLabel(a.date)}?" to { vm.deleteAdSpend(a.id) } }, enabled = !busy) { Icon(Icons.Outlined.Delete, "Remove") }
                            }
                        }
                        if (data.canEdit) MutedText("Importing a spend file stays on the website.")
                    }
                }
            }
            if (r.byProduct.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "By product") {
                        r.byProduct.take(25).forEach { p ->
                            Column(Modifier.padding(vertical = 6.dp)) {
                                Row { Text(p.name, Modifier.weight(1f), maxLines = 1); Text(p.profit?.let { Money.format(it.cents(), c) } ?: "No cost", fontWeight = FontWeight.Medium) }
                                MutedText("${p.units} sold · sales ${Money.format(p.sales.cents(), c)}" + (p.margin?.let { " · ${percent(it)} margin" } ?: ""))
                            }
                        }
                    }
                }
            }
        }
    }
    if (addExpense) ExpenseDialog(busy, onDismiss = { addExpense = false }) { vm.addExpense(it); addExpense = false }
    if (addAds) AdSpendDialog(busy, onDismiss = { addAds = false }) { vm.addAdSpend(it); addAds = false }
    confirm?.let { (text, action) -> ConfirmDialog(title = "Are you sure?", body = text, confirmLabel = "Yes", destructive = true, onConfirm = action, onDismiss = { confirm = null }) }
}

@Composable
private fun SalesCard(data: ProfitResponse) {
    val r = data.report; val c = r.currency
    SectionCard(title = "Sales") {
        LabeledValue("Orders placed", r.ordersPlaced.toString())
        LabeledValue("Order value", Money.format(r.grossOrderValue.cents(), c))
        LabeledValue("Cancelled (${r.cancelled.orders})", "− " + Money.format(r.cancelled.value.cents(), c))
        LabeledValue("Refunded", "− " + Money.format(r.refunded.cents(), c))
        LabeledValue("Net sales", Money.format(r.netSales.cents(), c), emphasize = true)
        HorizontalDivider(Modifier.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.outlineVariant)
        LabeledValue("Collected (${r.collected.orders})", Money.format(r.collected.sales.cents(), c))
        LabeledValue("Cash on delivery not yet paid (${r.unpaidCod.orders})", Money.format(r.unpaidCod.sales.cents(), c))
        if (r.unpaidOther.orders > 0) LabeledValue("Other unpaid (${r.unpaidOther.orders})", Money.format(r.unpaidOther.sales.cents(), c))
        LabeledValue("Tax included", Money.format(r.taxIncluded.cents(), c))
        LabeledValue("Delivery charged", Money.format(r.shippingCharged.cents(), c))
        LabeledValue("Discounts", Money.format(r.discounts.cents(), c))
        if (r.otherCurrencyOrders > 0) MutedText("${r.otherCurrencyOrders} orders in another currency are not counted.")
    }
}

@Composable
private fun CostsCard(data: ProfitResponse) {
    val r = data.report; val c = r.currency
    SectionCard(title = "Costs") {
        LabeledValue("Product cost", Money.format(r.productCost.total.cents(), c))
        if (r.productCost.missing.isNotEmpty()) MutedText("No cost entered for ${r.productCost.missing.size} products (${Money.format(r.productCost.missingSales.cents(), c)} of sales): ${r.productCost.missing.take(3).joinToString { it.name }}${if (r.productCost.missing.size > 3) "…" else ""}")
        LabeledValue("Delivery (${r.delivery.orders} orders)", r.delivery.total?.let { Money.format(it.cents(), c) } ?: "Not set")
        LabeledValue("Packaging (${r.packaging.orders} orders)", r.packaging.total?.let { Money.format(it.cents(), c) } ?: "Not set")
        LabeledValue("Running costs", Money.format(r.expenses.total.cents(), c))
        LabeledValue("Ads", Money.format(r.adSpend.total.cents(), c))
    }
}

@Composable
private fun ExpenseDialog(busy: Boolean, onDismiss: () -> Unit, onSave: (ExpenseRequest) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var amount by rememberSaveable { mutableStateOf("") }
    var monthly by rememberSaveable { mutableStateOf(true) }
    var start by rememberSaveable { mutableStateOf(LocalDate.now().withDayOfMonth(1).toString()) }
    val cents = Money.parse(amount)
    val dateOk = runCatching { LocalDate.parse(start) }.isSuccess
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add a running cost") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(name, { name = it.take(80) }, label = { Text("What is it (e.g. Rent)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(amount, { amount = it.take(14) }, label = { Text("Amount") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), isError = amount.isNotBlank() && cents == null, modifier = Modifier.fillMaxWidth())
                Row(verticalAlignment = Alignment.CenterVertically) { Checkbox(monthly, { monthly = it }); Text("Every month") }
                OutlinedTextField(start, { start = it.take(10) }, label = { Text(if (monthly) "From (YYYY-MM-DD)" else "Date (YYYY-MM-DD)") }, singleLine = true, isError = !dateOk, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { Button(onClick = { onSave(ExpenseRequest(name.trim(), cents!!, monthly, start)) }, enabled = !busy && name.isNotBlank() && cents != null && cents > 0 && dateOk) { Text("Add") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun AdSpendDialog(busy: Boolean, onDismiss: () -> Unit, onSave: (AdSpendRequest) -> Unit) {
    var platform by rememberSaveable { mutableStateOf("Meta") }
    var amount by rememberSaveable { mutableStateOf("") }
    var date by rememberSaveable { mutableStateOf(LocalDate.now().toString()) }
    val cents = Money.parse(amount)
    val dateOk = runCatching { LocalDate.parse(date) }.isSuccess
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add ad spend") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                MutedText("One amount per day and platform: saving the same day again replaces it.")
                OutlinedTextField(platform, { platform = it.take(40) }, label = { Text("Where (Meta, Google, TikTok…)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(amount, { amount = it.take(14) }, label = { Text("Amount spent") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), isError = amount.isNotBlank() && cents == null, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(date, { date = it.take(10) }, label = { Text("Day (YYYY-MM-DD)") }, singleLine = true, isError = !dateOk, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { Button(onClick = { onSave(AdSpendRequest(date, platform.trim(), cents!!)) }, enabled = !busy && platform.isNotBlank() && cents != null && cents > 0 && dateOk) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

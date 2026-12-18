package com.yallahaul.admin.ui.pos

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.CurrencyExchange
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.EventNote
import androidx.compose.material.icons.outlined.Gavel
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Replay
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.CloseShiftRequest
import com.yallahaul.admin.core.model.PosShiftRow
import com.yallahaul.admin.core.model.cents
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MetricTile
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.ReauthPrompt
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.TileRow
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.components.percent
import com.yallahaul.admin.ui.navigation.Routes
import com.yallahaul.admin.ui.reports.methodLabel
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// POS management: the web admin's POS pages on the phone. What each person sees follows their permissions; the server
// checks every change again.

fun lbp(amount: Long?): String = "LBP " + String.format(Locale.US, "%,d", amount ?: 0)
fun usd(cents: Long?): String = Money.format(cents ?: 0, "USD")

private data class PosEntry(val title: String, val subtitle: String, val icon: ImageVector, val route: String)

@Composable
fun PosHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    val seesShifts = user.can("reports.view") || user.can("pos.approve")
    AdminScreen("POS", onBack) {
        if (seesShifts) PosOpenNow(user, open) else LoadedList(LoadState.Ready(Unit), {}) { item { PosMenu(user, open) } }
    }
}

@Composable
private fun PosMenu(user: AppUser, open: (String) -> Unit) {
    val reports = user.can("reports.view")
    val entries = buildList {
        if (reports || user.can("pos.approve")) add(PosEntry("Sessions", "Every shift: who, which register, counted vs expected", Icons.Outlined.Schedule, Routes.POS_SESSIONS))
        if (reports) {
            add(PosEntry("Day report", "One day at the counter in full", Icons.Outlined.EventNote, Routes.POS_DAY))
            add(PosEntry("Sales", "Every invoice, with items and how it was paid", Icons.Outlined.ReceiptLong, Routes.posList("invoices")))
            add(PosEntry("Payments", "Money in and out, by method", Icons.Outlined.Payments, Routes.posList("payments")))
            add(PosEntry("Returns", "Refunds and exchanges", Icons.Outlined.Replay, Routes.posList("returns")))
            add(PosEntry("Voids", "Items taken out of a sale before it was paid", Icons.Outlined.DeleteSweep, Routes.posList("voids")))
            add(PosEntry("Manager approvals", "Discounts, price changes, cash out, rate changes", Icons.Outlined.Gavel, Routes.posList("activity")))
        }
        if (user.can("customers.view") || reports) add(PosEntry("On-account customers", "Who owes the shop, and for how long", Icons.Outlined.AccountBalanceWallet, Routes.POS_ACCOUNTS))
        if (user.can("settings.view")) {
            add(PosEntry("Registers", "The shop's cash drawers", Icons.Outlined.PointOfSale, Routes.POS_REGISTERS))
            add(PosEntry("Employees", "Discount limits and which registers each person may open", Icons.Outlined.Badge, Routes.POS_STAFF))
        }
        if (user.can("settings.view") || user.can("pos.rates")) add(PosEntry("Exchange rate", "LBP per USD at the counter", Icons.Outlined.CurrencyExchange, Routes.POS_RATE))
    }
    ConstrainedColumn {
        SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
            entries.forEachIndexed { i, e ->
                if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                ListRow(e.title, subtitle = e.subtitle, leading = { IconBadge(e.icon, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(e.route) })
            }
        }
    }
}

/** The hub: open drawers first (a manager can end one left open), then the menu. */
@Composable
private fun PosOpenNow(user: AppUser, open: (String) -> Unit, vm: PosSessionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    var closing by remember { mutableStateOf<PosShiftRow?>(null) }
    LoadedList(state, vm::load) { data ->
        val openShifts = data.shifts.filter { it.open }
        item {
            ConstrainedColumn {
                SectionCard(title = "Open now") {
                    if (openShifts.isEmpty()) MutedText("No register is open.")
                    openShifts.forEach { s -> ShiftLine(s, canClose = user.can("pos.approve")) { closing = s } }
                }
            }
        }
        item { PosMenu(user, open) }
    }
    closing?.let { s -> CloseShiftDialog(s, onDismiss = { closing = null }) { vm.close(it); closing = null } }
    CloseResult(vm)
}

@Composable
private fun ShiftLine(s: PosShiftRow, canClose: Boolean, onClose: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("${s.register} · ${s.cashier}", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            MutedText((if (s.status == "SUSPENDED") "Paused · " else "") + "open since ${Dates.dateTime(s.openedAt)}")
        }
        if (canClose) TextButton(onClick = onClose) { Text("End shift") }
    }
}

@Composable
private fun CloseShiftDialog(s: PosShiftRow, onDismiss: () -> Unit, onClose: (CloseShiftRequest) -> Unit) {
    var usdText by rememberSaveable { mutableStateOf("") }
    var lbpText by rememberSaveable { mutableStateOf("") }
    var note by rememberSaveable { mutableStateOf("") }
    val usdCents = if (usdText.isBlank()) 0L else Money.parse(usdText)
    val lbpAmount = if (lbpText.isBlank()) 0L else lbpText.replace(",", "").toLongOrNull()?.takeIf { it >= 0 }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("End ${s.cashier}'s shift") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                MutedText("For a shift left open on ${s.register}. Count the drawer, enter what is in it, and say why. The difference from what is expected is recorded with your name.")
                OutlinedTextField(usdText, { usdText = it.take(12) }, label = { Text("Dollars in the drawer") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), isError = usdCents == null, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(lbpText, { lbpText = it.take(14) }, label = { Text("Pounds (LBP) in the drawer") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), isError = lbpAmount == null, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(note, { note = it.take(500) }, label = { Text("Why (e.g. cashier left at 4 pm)") }, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { Button(onClick = { onClose(CloseShiftRequest(s.id, usdCents!!, lbpAmount!!, note.trim())) }, enabled = usdCents != null && lbpAmount != null && note.trim().length >= 3) { Text("End shift") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun CloseResult(vm: PosSessionsViewModel) {
    val closed by vm.closed.collectAsStateWithLifecycle()
    closed?.let { r ->
        AlertDialog(
            onDismissRequest = vm::dismissResult,
            title = { Text("Shift ended") },
            text = {
                Column {
                    LabeledValue("Expected", "${usd(r.report.expected.usd)} · ${lbp(r.report.expected.lbp)}")
                    r.report.counted?.let { LabeledValue("Counted", "${usd(it.usd)} · ${lbp(it.lbp)}") }
                    r.report.difference?.let { d ->
                        val off = (d.cents ?: 0)
                        LabeledValue("Difference", if (off == 0L) "None" else (if (off > 0) "Over " else "Short ") + usd(kotlin.math.abs(off)), emphasize = true)
                    }
                }
            },
            confirmButton = { TextButton(onClick = vm::dismissResult) { Text("OK") } },
        )
    }
}

// ---------- Sessions ----------

@Composable
fun PosSessionsScreen(user: AppUser, onBack: () -> Unit, vm: PosSessionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    var closing by remember { mutableStateOf<PosShiftRow?>(null) }
    AdminScreen("Sessions", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            if (data.shifts.isEmpty()) item { EmptyView("No shifts yet", "Shifts appear here once a cashier opens a register at the POS.") }
            items(data.shifts, key = { it.id }) { s ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${s.register} · ${s.cashier}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            Pill(when (s.status) { "OPEN" -> "Open"; "SUSPENDED" -> "Paused"; else -> "Closed" }, if (s.open) Tone.Success else Tone.Neutral)
                        }
                        MutedText("${Dates.dateTime(s.openedAt)}" + (s.closedAt?.let { " to ${Dates.dateTime(it)}" } ?: ""))
                        if (!s.open && s.expectedUsd != null) {
                            LabeledValue("Expected", "${usd(s.expectedUsd)} · ${lbp(s.expectedLbp)}")
                            LabeledValue("Counted", "${usd(s.countedUsd)} · ${lbp(s.countedLbp)}")
                            val diffUsd = (s.countedUsd ?: 0) - s.expectedUsd
                            val diffLbp = (s.countedLbp ?: 0) - (s.expectedLbp ?: 0)
                            if (diffUsd != 0L || diffLbp != 0L) Pill("Off by ${usd(diffUsd)} · ${lbp(diffLbp)}", Tone.Warning)
                        }
                        if (s.open && user.can("pos.approve")) TextButton(onClick = { closing = s }) { Text("End shift") }
                    }
                }
            }
        }
    }
    closing?.let { s -> CloseShiftDialog(s, onDismiss = { closing = null }) { vm.close(it); closing = null } }
    CloseResult(vm)
}

// ---------- Day report ----------

@Composable
fun PosDayScreen(onBack: () -> Unit, vm: PosDayViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val day by vm.day.collectAsStateWithLifecycle()
    AdminScreen("Day report", onBack, onRefresh = vm::load) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { vm.shift(-1) }) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Day before") }
            Text(day.format(DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", Locale.US)), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            IconButton(onClick = { vm.shift(1) }, enabled = day.isBefore(LocalDate.now())) { Icon(Icons.AutoMirrored.Rounded.ArrowForward, "Day after") }
        }
        LoadedList(state, vm::load) { data ->
            val r = data.report
            val s = r.summary.summary
            val c = r.currency
            item {
                ConstrainedColumn {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        TileRow { m -> MetricTile("Net sales", Money.format(s.net.cents(), c), m, caption = "${s.sales} sales"); MetricTile("Profit", Money.format(s.profit.cents(), c), m, caption = "${percent(s.margin)} margin") }
                        TileRow { m -> MetricTile("Returns", Money.format(s.refunds.cents(), c), m, caption = "${s.refundCount} returns"); MetricTile("Voids", r.voids.totals.count.toString(), m, caption = Money.format(r.voids.totals.value, c)) }
                    }
                }
            }
            if (r.summary.methods.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Paid with") { r.summary.methods.forEach { LabeledValue(methodLabel(it.method), Money.format(it.amount.cents(), c)) }; if (s.lbpTaken > 0) LabeledValue("Pounds taken", lbp(s.lbpTaken.cents())) } }
            }
            if (r.summary.cashiers.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Cashiers") { r.summary.cashiers.forEach { LabeledValue("${it.name} · ${it.sales} sales", Money.format(it.net.cents(), c)) } } }
            }
            if (r.shifts.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Shifts") { r.shifts.forEach { LabeledValue(it.register, Dates.dateTime(it.openedAt).substringAfter(", ") + " – " + (it.closedAt?.let { t -> Dates.dateTime(t).substringAfter(", ") } ?: "still open")) } } }
            }
            if (r.approvals.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Approvals") { r.approvals.take(15).forEach { a -> Column(Modifier.padding(vertical = 4.dp)) { Text(a.what, style = MaterialTheme.typography.bodyMedium); MutedText("${a.cashier ?: ""}" + (a.approvedBy?.let { " · approved by $it" } ?: "") + " · " + Dates.dateTime(a.at).substringAfter(", ")) } } } }
            }
            if (r.rateChanges.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Rate changes") { r.rateChanges.forEach { LabeledValue("${Dates.dateTime(it.at).substringAfter(", ")} · ${it.by ?: ""}", lbp(it.lbpPerUsd) + " / $1") } } }
            }
            if (r.timeline.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "The day in order") {
                        r.timeline.take(60).forEach { t ->
                            Row(Modifier.padding(vertical = 3.dp)) {
                                Text(Dates.dateTime(t.at).substringAfter(", "), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(end = 10.dp))
                                Text(t.text, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                                t.amount?.let { Text(Money.format(it, c), style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium) }
                            }
                        }
                        if (r.timeline.size > 60) MutedText("${r.timeline.size - 60} more on the website.")
                    }
                }
            }
            if (s.sales == 0 && r.timeline.isEmpty()) item { EmptyView("Nothing at the counter this day") }
            item { Spacer(Modifier.padding(bottom = 16.dp)) }
        }
    }
}

package com.yallahaul.admin.ui.pos

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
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
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.PosApproval
import com.yallahaul.admin.core.model.PosInvoice
import com.yallahaul.admin.core.model.PosPayment
import com.yallahaul.admin.core.model.PosRegister
import com.yallahaul.admin.core.model.PosReturn
import com.yallahaul.admin.core.model.PosStaffMember
import com.yallahaul.admin.core.model.PosStaffRequest
import com.yallahaul.admin.core.model.PosVoid
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MetricTile
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RangeChoice
import com.yallahaul.admin.ui.components.SearchField
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.TileRow
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.reports.methodLabel
import com.yallahaul.admin.ui.staff.plural

// ---------- History lists ----------

fun posListTitle(kind: String) = when (kind) { "invoices" -> "Sales"; "payments" -> "Payments"; "returns" -> "Returns"; "voids" -> "Voids"; else -> "Manager approvals" }

@Composable
fun PosHistoryScreen(onBack: () -> Unit, vm: PosHistoryViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val days by vm.days.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    AdminScreen(posListTitle(vm.kind), onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            item { RangeChoice(days, vm::setDays) }
            item { SearchField(query, vm::search, if (vm.kind == "invoices") "Number, customer, product" else "Search", onSearch = vm::load) }
            item { MutedText("${data.rows.size} in ${Dates.dayLabel(data.from)} to ${Dates.dayLabel(data.to)}") }
            if (data.rows.isEmpty()) item { EmptyView("Nothing in these days") }
            items(data.rows.take(300), key = { (it as? PosInvoice)?.id ?: (it as? PosPayment)?.id ?: (it as? PosReturn)?.id ?: (it as? PosVoid)?.id ?: it.hashCode() }) { row ->
                ConstrainedColumn {
                    when (row) {
                        is PosInvoice -> InvoiceCard(row)
                        is PosPayment -> SectionCard {
                            Row { Text(methodLabel(row.method) + (row.sale?.let { " · #$it" } ?: ""), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Text(usd(row.amount), fontWeight = FontWeight.Medium, color = if (row.amount < 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface) }
                            MutedText("${row.type} · ${row.cashier ?: ""} · ${Dates.dateTime(row.at)}" + (row.lbp?.let { " · ${lbp(it)}" } ?: ""))
                        }
                        is PosReturn -> SectionCard {
                            Row { Text("Return on #${row.orderNumber}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Text(usd(row.amount), fontWeight = FontWeight.Medium) }
                            MutedText("${row.reason ?: "No reason given"} · ${row.cashier ?: ""}" + (row.approvedBy?.let { " · approved by $it" } ?: "") + " · " + Dates.dateTime(row.at))
                            MutedText(row.items.joinToString { "${it.quantity} × ${it.name}" + (if (it.condition == "DAMAGED") " (damaged)" else "") })
                            MutedText("Given back: " + row.refund.joinToString { "${methodLabel(it.method)} ${usd(it.amount)}" } + (row.exchangeOrderNumber?.let { " · exchanged for #$it" } ?: ""))
                        }
                        is PosVoid -> SectionCard {
                            Row { Text("${row.quantity} × ${row.name}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Text(usd(row.value), fontWeight = FontWeight.Medium) }
                            MutedText("${if (row.kind == "SALE") "Whole sale" else "Item"} removed · ${row.cashier}" + (row.register?.let { " · $it" } ?: "") + " · " + Dates.dateTime(row.at))
                        }
                        is PosApproval -> SectionCard {
                            Row { Text(row.what, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); row.amount?.let { Text(usd(it), fontWeight = FontWeight.Medium) } }
                            MutedText("${row.cashier ?: ""}" + (row.approvedBy?.let { " · approved by $it" } ?: "") + " · " + Dates.dateTime(row.at))
                        }
                    }
                }
            }
            if (data.rows.size > 300) item { MutedText("Showing the newest 300. Choose fewer days or search to see the rest.") }
        }
    }
}

@Composable
private fun InvoiceCard(row: PosInvoice) {
    var open by remember { mutableStateOf(false) }
    SectionCard(Modifier.clickable { open = !open }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("#${row.number}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            if (row.status == "REFUNDED" || row.status == "PARTIALLY_REFUNDED") Pill("Returned", Tone.Warning)
            Text(usd(row.total), fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 8.dp))
        }
        MutedText("${plural(row.units, "item")} · ${row.tenders.joinToString { methodLabel(it.method) }} · ${row.cashier ?: ""} · ${Dates.dateTime(row.at)}")
        if (open) {
            HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)
            row.items.forEach { LabeledValue("${it.quantity} × ${it.name}", usd(it.total)) }
            if (row.discount > 0) LabeledValue("Discount" + (row.discountApprovedBy?.let { " (approved by $it)" } ?: ""), "− " + usd(row.discount))
            row.tenders.forEach { LabeledValue(methodLabel(it.method), usd(it.amount) + (it.lbp?.let { l -> " (${lbp(l)})" } ?: "")) }
            row.customer?.name?.let { LabeledValue("Customer", it) }
            row.register?.let { LabeledValue("Register", it) }
            row.rate?.let { LabeledValue("Rate", "${lbp(it)} / $1") }
        }
    }
}

// ---------- On-account customers ----------

@Composable
fun PosAccountsScreen(onBack: () -> Unit, vm: PosAccountsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    AdminScreen("On-account customers", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            val t = data.totals
            item { ConstrainedColumn { TileRow { m -> MetricTile("Owed to the shop", usd(t.owed), m, caption = "${t.customers} customers"); MetricTile("Over 90 days", usd(t.over90), m, caption = "31–90 days: ${usd(t.d60 + t.d90)}") } } }
            if (data.rows.isEmpty()) item { EmptyView("No one owes the shop") }
            items(data.rows, key = { it.userId }) { a ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(a.name, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            if (a.overLimit) Pill("Over limit", Tone.Danger)
                            Text(usd(a.balance), fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 8.dp))
                        }
                        MutedText(listOfNotNull(a.phone, a.email).joinToString(" · "))
                        LabeledValue("Limit", a.limit?.let { "${usd(it)} (${usd(a.available)} left)" } ?: "None")
                        LabeledValue("Age of the debt", "≤30d ${usd(a.aging.d30)} · 31–60d ${usd(a.aging.d60)} · 61–90d ${usd(a.aging.d90)} · 90d+ ${usd(a.aging.over90)}")
                        LabeledValue("Last payment", a.lastPayment?.let { Dates.relative(it) } ?: "Never")
                    }
                }
            }
        }
    }
}

// ---------- Registers ----------

@Composable
fun PosRegistersScreen(user: AppUser, onBack: () -> Unit, vm: PosRegistersViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("settings.manage")
    var naming by remember { mutableStateOf<PosRegister?>(null) }
    var adding by remember { mutableStateOf(false) }
    var retiring by remember { mutableStateOf<PosRegister?>(null) }
    AdminScreen("Registers", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add a register") } }) {
        LoadedList(state, vm::load) { data ->
            if (data.registers.isEmpty()) item { EmptyView("No registers", "Add one for each cash drawer at the counter.") }
            items(data.registers, key = { it.id }) { r ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(r.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Pill(when { r.status == "RETIRED" -> "Retired"; r.shifts.isNotEmpty() -> "Open"; else -> "Closed" }, when { r.status == "RETIRED" -> Tone.Neutral; r.shifts.isNotEmpty() -> Tone.Success; else -> Tone.Info })
                        }
                        r.shifts.firstOrNull()?.let { MutedText("Open since ${Dates.dateTime(it.openedAt)}") }
                        if (canManage) Row {
                            TextButton(onClick = { naming = r }, enabled = !busy) { Text("Rename") }
                            if (r.status == "RETIRED") TextButton(onClick = { vm.setStatus(r.id, retired = false) }, enabled = !busy) { Text("Use again") }
                            else TextButton(onClick = { retiring = r }, enabled = !busy && r.shifts.isEmpty()) { Text("Retire") }
                        }
                    }
                }
            }
        }
    }
    if (adding) NameDialog("Add a register", "", onDismiss = { adding = false }) { vm.add(it); adding = false }
    naming?.let { r -> NameDialog("Rename register", r.name, onDismiss = { naming = null }) { vm.rename(r.id, it); naming = null } }
    retiring?.let { r -> ConfirmDialog(title = "Retire ${r.name}?", body = "It can no longer be opened at the POS. Its history stays, and you can use it again later.", confirmLabel = "Retire", destructive = true, onConfirm = { vm.setStatus(r.id, retired = true) }, onDismiss = { retiring = null }) }
}

@Composable
private fun NameDialog(title: String, initial: String, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var name by rememberSaveable { mutableStateOf(initial) }
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(title) },
        text = { OutlinedTextField(name, { name = it.take(60) }, label = { Text("Name (e.g. Front counter)") }, singleLine = true, modifier = Modifier.fillMaxWidth()) },
        confirmButton = { Button(onClick = { onSave(name.trim()) }, enabled = name.trim().length >= 2) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ---------- Employees ----------

@Composable
fun PosStaffScreen(user: AppUser, onBack: () -> Unit, vm: PosStaffViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    var editing by remember { mutableStateOf<PosStaffMember?>(null) }
    AdminScreen("Employees", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { data ->
            item { ConstrainedColumn { MutedText("Everyone who can sell at the POS. The shop's discount limit is ${data.shopLimit.toInt()}%; a person can have their own. Registers: empty means any register.") } }
            items(data.staff, key = { it.id }) { s ->
                ConstrainedColumn {
                    SectionCard {
                        Text(s.name.ifBlank { s.email }, style = MaterialTheme.typography.titleMedium)
                        MutedText(s.role)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 4.dp)) {
                            if (s.owner) Pill("Owner", Tone.Brand)
                            if (s.canApprove) Pill("Approves", Tone.Info)
                            if (!s.canDiscount) Pill("No discounts", Tone.Neutral)
                        }
                        LabeledValue("Discount limit", if (!s.canDiscount) "Can't discount" else s.discountLimit?.let { "${it.toInt()}% (own)" } ?: "${data.shopLimit.toInt()}% (shop's)")
                        LabeledValue("Registers", if (s.registers.isEmpty()) "Any" else s.registers.mapNotNull { id -> data.registers.firstOrNull { it.id == id }?.name }.joinToString())
                        if (user.can("settings.manage")) TextButton(onClick = { editing = s }, enabled = !busy) { Text("Change") }
                    }
                }
            }
        }
    }
    val data = (state as? com.yallahaul.admin.ui.components.LoadState.Ready)?.data
    editing?.let { s -> if (data != null) StaffPosDialog(s, data.registers.filter { it.status != "RETIRED" }, data.shopLimit, onDismiss = { editing = null }) { vm.save(it); editing = null } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StaffPosDialog(s: PosStaffMember, registers: List<com.yallahaul.admin.core.model.PosRegisterLite>, shopLimit: Double, onDismiss: () -> Unit, onSave: (PosStaffRequest) -> Unit) {
    var limit by rememberSaveable { mutableStateOf(s.discountLimit?.toInt()?.toString() ?: "") }
    var chosen by remember { mutableStateOf(s.registers.toSet()) }
    val limitValue = limit.trim().toDoubleOrNull()
    val limitOk = limit.isBlank() || (limitValue != null && limitValue in 0.0..100.0)
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(s.name.ifBlank { s.email }) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(limit, { limit = it.take(5) }, label = { Text("Discount limit % (empty: shop's ${shopLimit.toInt()}%)") }, singleLine = true, isError = !limitOk, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                Text("Registers they may open", style = MaterialTheme.typography.titleSmall)
                MutedText("None ticked: any register.")
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    registers.forEach { r -> FilterChip(selected = r.id in chosen, onClick = { chosen = if (r.id in chosen) chosen - r.id else chosen + r.id }, label = { Text(r.name) }) }
                }
            }
        },
        confirmButton = { Button(onClick = { onSave(PosStaffRequest(s.id, limit.trim().ifBlank { null }?.toDoubleOrNull(), chosen.toList())) }, enabled = limitOk) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ---------- Exchange rate ----------

@Composable
fun PosRateScreen(user: AppUser, onBack: () -> Unit, vm: PosRateViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    var setting by remember { mutableStateOf(false) }
    AdminScreen("Exchange rate", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { data ->
            item {
                ConstrainedColumn {
                    SectionCard {
                        Text("Now", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(data.current?.let { "${lbp(it.lbpPerUsd)} per $1" } ?: "Not set", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                        data.current?.let { MutedText("Since ${Dates.dateTime(it.effectiveAt)}") }
                        MutedText("A new rate applies to sales from now on; past sales keep the rate they were made at.")
                        if (user.can("pos.rates")) Button(onClick = { setting = true }, enabled = !busy, modifier = Modifier.padding(top = 8.dp)) { Text("Set a new rate") }
                    }
                }
            }
            if (data.history.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "History") { data.history.forEach { LabeledValue(Dates.dateTime(it.effectiveAt) + (it.note?.let { n -> " · $n" } ?: ""), lbp(it.lbpPerUsd)) } } }
            }
        }
    }
    if (setting) {
        var rate by rememberSaveable { mutableStateOf("") }
        var note by rememberSaveable { mutableStateOf("") }
        val value = rate.replace(",", "").trim().toLongOrNull()?.takeIf { it > 0 }
        AlertDialog(
            onDismissRequest = { setting = false }, title = { Text("New LBP rate") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    OutlinedTextField(rate, { rate = it.take(12) }, label = { Text("Pounds per dollar (e.g. 89500)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(note, { note = it.take(200) }, label = { Text("Note (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = { Button(onClick = { vm.set(value!!, note.trim().ifBlank { null }); setting = false }, enabled = value != null) { Text("Set rate") } },
            dismissButton = { TextButton(onClick = { setting = false }) { Text("Cancel") } },
        )
    }
}

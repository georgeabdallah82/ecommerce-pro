package com.yallahaul.admin.ui.storesettings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Build
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material.icons.outlined.CreditCard
import androidx.compose.material.icons.outlined.Gavel
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.MailOutline
import androidx.compose.material.icons.outlined.MonitorHeart
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Percent
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.outlined.ShoppingCartCheckout
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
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
import com.yallahaul.admin.core.model.NewZoneRequest
import com.yallahaul.admin.core.model.RatePatch
import com.yallahaul.admin.core.model.ShippingZone
import com.yallahaul.admin.core.model.TaxRate
import com.yallahaul.admin.core.model.TaxRateRequest
import com.yallahaul.admin.core.model.ZonePatch
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.ErrorView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadingView
import com.yallahaul.admin.ui.components.LocalStore
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes

private val SECTION_ICONS: Map<String, ImageVector> = mapOf(
    "maintenance" to Icons.Outlined.Build, "store" to Icons.Outlined.Storefront, "payments" to Icons.Outlined.CreditCard,
    "checkout" to Icons.Outlined.ShoppingCartCheckout, "policies" to Icons.Outlined.Gavel, "costs" to Icons.Outlined.Savings,
    "selling" to Icons.Outlined.Campaign, "notifications" to Icons.Outlined.Notifications, "emails" to Icons.Outlined.MailOutline,
)

@Composable
fun StoreSettingsHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: StoreSettingsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    AdminScreen("Store settings", onBack, onRefresh = vm::load) {
        LoadedList(if (user.can("settings.view")) state else LoadState.Ready(emptyMap()), vm::load) { saved ->
            if (user.can("settings.view")) {
                val closed = saved["maintenance.enabled"] == "true"
                if (closed) item { ConstrainedColumn { SectionCard { Pill("Store closed", Tone.Danger); MutedText("Maintenance mode is on: customers see a page instead of the store.") } } }
                item {
                    ConstrainedColumn {
                        SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                            SETTING_SECTIONS.forEachIndexed { i, s ->
                                if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                                ListRow(s.title, subtitle = s.subtitle, leading = { IconBadge(SECTION_ICONS[s.id] ?: Icons.Outlined.Storefront, if (s.id == "maintenance" && closed) Tone.Danger else Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(Routes.settingsSection(s.id)) })
                            }
                        }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                        val more = buildList {
                            if (user.can("shipping.view")) add(Triple("Delivery zones and rates", Icons.Outlined.LocalShipping, Routes.SHIPPING))
                            if (user.can("tax.view")) add(Triple("Tax rates", Icons.Outlined.Percent, Routes.TAX))
                            if (user.can("settings.view")) add(Triple("System health", Icons.Outlined.MonitorHeart, Routes.HEALTH))
                        }
                        more.forEachIndexed { i, (title, icon, route) ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                            ListRow(title, leading = { IconBadge(icon, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(route) })
                        }
                    }
                }
            }
            item { ConstrainedColumn { MutedText("Payment provider keys, WhatsApp and Meta keys, tracking pixels, the theme and custom data are set on the website.") } }
        }
    }
}

@Composable
fun SettingsSectionScreen(user: AppUser, sectionId: String, onBack: () -> Unit, vm: StoreSettingsViewModel = hiltViewModel()) {
    val section = SETTING_SECTIONS.first { it.id == sectionId }
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canEdit = user.can("settings.manage")
    when (val s = state) {
        is LoadState.Loading -> AdminScreen(section.title, onBack) { LoadingView() }
        is LoadState.Failed -> AdminScreen(section.title, onBack) { ErrorView(s.error, vm::load) }
        is LoadState.Ready -> {
            val saved = s.data
            val edits = remember(saved) { mutableStateMapOf<String, String>().apply { section.fields.forEach { put(it.key, displayValue(it, saved)) } } }
            val invalid = section.fields.filter { storedValue(it, edits[it.key].orEmpty()) == null }.map { it.key }.toSet()
            val changed = section.fields.mapNotNull { f -> val v = edits[f.key].orEmpty(); if (v != displayValue(f, saved)) storedValue(f, v)?.let { f.key to it } else null }.toMap()
            var confirm by remember { mutableStateOf(false) }
            val turningOnMaintenance = changed["maintenance.enabled"] == "true"
            AdminScreen(section.title, onBack, onRefresh = vm::load, busy = busy) {
                LoadedList(LoadState.Ready(Unit), vm::load) {
                    section.warning?.let { w -> item { ConstrainedColumn { MutedText(w) } } }
                    item {
                        ConstrainedColumn {
                            SectionCard {
                                section.fields.forEach { f -> FieldEditor(f, edits[f.key].orEmpty(), canEdit && !busy, f.key in invalid) { edits[f.key] = it } }
                            }
                        }
                    }
                    if (canEdit) item {
                        ConstrainedColumn {
                            Button(onClick = { if (turningOnMaintenance) confirm = true else vm.save(changed) }, enabled = !busy && changed.isNotEmpty() && invalid.isEmpty(), modifier = Modifier.fillMaxWidth()) { Text(if (changed.isEmpty()) "No changes" else "Save ${changed.size} change" + if (changed.size == 1) "" else "s") }
                        }
                    } else item { ConstrainedColumn { MutedText("You can see these settings; changing them needs the Settings permission.") } }
                }
            }
            if (confirm) ConfirmDialog(title = "Close the store?", body = "Customers see the maintenance page instead of the store until you turn this off. Signed-in staff keep seeing the store.", confirmLabel = "Close the store", destructive = true, onConfirm = { vm.save(changed) }, onDismiss = { confirm = false })
        }
    }
}

@Composable
private fun FieldEditor(f: SettingField, value: String, enabled: Boolean, invalid: Boolean, onChange: (String) -> Unit) {
    when (f) {
        is SettingField.Toggle -> Row(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { Text(f.label, style = MaterialTheme.typography.bodyLarge); f.help?.let { MutedText(it) } }
            Switch(checked = value == "true", onCheckedChange = { onChange(it.toString()) }, enabled = enabled)
        }
        is SettingField.Choice -> {
            var open by remember { mutableStateOf(false) }
            Box(Modifier.padding(vertical = 6.dp)) {
                OutlinedButton(onClick = { open = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
                    Text("${f.label}: " + (f.options.firstOrNull { it.first == value }?.second ?: value), Modifier.weight(1f)); Icon(Icons.Rounded.ExpandMore, null)
                }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) { f.options.forEach { (v, l) -> DropdownMenuItem(text = { Text(l) }, onClick = { open = false; onChange(v) }) } }
            }
        }
        is SettingField.Cents -> Column(Modifier.padding(vertical = 6.dp)) {
            OutlinedTextField(value, { onChange(it.take(14)) }, label = { Text(f.label) }, prefix = { Text(Money.symbol(LocalStore.current.currency)) }, singleLine = true, enabled = enabled, isError = invalid, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
            f.help?.let { MutedText(it) }
        }
        is SettingField.Text -> Column(Modifier.padding(vertical = 6.dp)) {
            OutlinedTextField(
                value, { onChange(it.take(if (f.multiline) 2000 else 300)) }, label = { Text(f.label) }, singleLine = !f.multiline, minLines = if (f.multiline) 3 else 1,
                enabled = enabled, isError = invalid,
                keyboardOptions = KeyboardOptions(keyboardType = when { f.number -> KeyboardType.Decimal; f.email -> KeyboardType.Email; else -> KeyboardType.Text }),
                modifier = Modifier.fillMaxWidth(),
            )
            f.help?.let { MutedText(it) }
        }
    }
}

// ---------- Delivery zones ----------

@Composable
fun ShippingScreen(user: AppUser, onBack: () -> Unit, vm: ShippingViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canEdit = user.can("shipping.manage")
    val currency = LocalStore.current.currency
    var editing by remember { mutableStateOf<ShippingZone?>(null) }
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<ShippingZone?>(null) }
    AdminScreen("Delivery zones", onBack, onRefresh = vm::load, busy = busy, actions = { if (canEdit) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add a zone") } }) {
        LoadedList(state, vm::load) { zones ->
            if (zones.isEmpty()) item { EmptyView("No delivery zones", "Add one so customers can choose delivery at checkout.") }
            items(zones, key = { it.id }) { z ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(z.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Pill(if (z.isActive) "On" else "Off", if (z.isActive) Tone.Success else Tone.Neutral)
                        }
                        MutedText("Countries: " + if (z.countries == "*") "everywhere" else z.countries)
                        z.rates.forEach { r ->
                            LabeledValue(r.name + (r.estimatedDays?.let { " · $it days" } ?: "") + if (!r.isActive) " (off)" else "", Money.format(r.price, currency) + (r.freeAbove?.let { " · free over ${Money.format(it, currency)}" } ?: ""))
                        }
                        if (canEdit) Row { TextButton(onClick = { editing = z }, enabled = !busy) { Text("Edit") }; TextButton(onClick = { deleting = z }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) } }
                    }
                }
            }
        }
    }
    if (adding) ZoneDialog(null, currency, onDismiss = { adding = false }) { name, countries, rate, active ->
        vm.add(NewZoneRequest(name, countries, rate.name ?: "Standard", rate.price ?: 0, rate.freeAbove, rate.estimatedDays)); adding = false
    }
    editing?.let { z -> ZoneDialog(z, currency, onDismiss = { editing = null }) { name, countries, rate, active -> vm.update(ZonePatch(z.id, name, countries, active, rate.takeIf { it.id.isNotBlank() })); editing = null } }
    deleting?.let { z -> ConfirmDialog(title = "Delete ${z.name}?", body = "Customers in it can no longer choose delivery to it at checkout.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(z.id) }, onDismiss = { deleting = null }) }
}

@Composable
private fun ZoneDialog(zone: ShippingZone?, currency: String, onDismiss: () -> Unit, onSave: (String, String, RatePatch, Boolean) -> Unit) {
    val rate = zone?.rates?.firstOrNull()
    var name by rememberSaveable { mutableStateOf(zone?.name ?: "") }
    var countries by rememberSaveable { mutableStateOf(zone?.countries ?: "LB") }
    var active by rememberSaveable { mutableStateOf(zone?.isActive ?: true) }
    var rateName by rememberSaveable { mutableStateOf(rate?.name ?: "Standard") }
    var price by rememberSaveable { mutableStateOf(rate?.let { Money.toInput(it.price, currency) } ?: "") }
    var freeAbove by rememberSaveable { mutableStateOf(rate?.freeAbove?.let { Money.toInput(it, currency) } ?: "") }
    var days by rememberSaveable { mutableStateOf(rate?.estimatedDays?.toString() ?: "") }
    val priceCents = Money.parse(price, currency)
    val freeCents = if (freeAbove.isBlank()) null else Money.parse(freeAbove, currency)
    val ok = name.isNotBlank() && priceCents != null && (freeAbove.isBlank() || freeCents != null) && (days.isBlank() || days.toIntOrNull() != null)
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(if (zone == null) "Add a delivery zone" else "Edit ${zone.name}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(120) }, label = { Text("Zone name (e.g. Beirut)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(countries, { countries = it.take(200) }, label = { Text("Country codes (LB, or * for all)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(rateName, { rateName = it.take(120) }, label = { Text("Rate name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(price, { price = it.take(12) }, label = { Text("Price") }, singleLine = true, isError = price.isNotBlank() && priceCents == null, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(freeAbove, { freeAbove = it.take(12) }, label = { Text("Free above (optional)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(days, { days = it.take(3) }, label = { Text("Days to deliver (optional)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                if (zone != null) Row(verticalAlignment = Alignment.CenterVertically) { Text("Zone is on", Modifier.weight(1f)); Switch(active, { active = it }) }
                if ((zone?.rates?.size ?: 0) > 1) MutedText("This zone has ${zone!!.rates.size} rates; the app edits the first. The others are edited on the website.")
            }
        },
        confirmButton = { Button(onClick = { onSave(name.trim(), countries.trim().ifBlank { "*" }, RatePatch(rate?.id ?: "", rateName.trim(), priceCents, freeCents, days.toIntOrNull()), active) }, enabled = ok) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ---------- Tax rates ----------

@Composable
fun TaxScreen(user: AppUser, onBack: () -> Unit, vm: TaxViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canEdit = user.can("tax.manage")
    var editing by remember { mutableStateOf<TaxRate?>(null) }
    var adding by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<TaxRate?>(null) }
    AdminScreen("Tax rates", onBack, onRefresh = vm::load, busy = busy, actions = { if (canEdit) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add a tax rate") } }) {
        LoadedList(state, vm::load) { rates ->
            if (rates.isEmpty()) item { EmptyView("No tax rates", "Without one, no tax is added at checkout.") }
            items(rates, key = { it.id }) { r ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${r.name} · ${r.rate.toBigDecimal().stripTrailingZeros().toPlainString()}%", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            if (canEdit) Switch(r.isActive, { on -> vm.save(TaxRateRequest(id = r.id, isActive = on)) }, enabled = !busy) else Pill(if (r.isActive) "On" else "Off", if (r.isActive) Tone.Success else Tone.Neutral)
                        }
                        MutedText("Countries: " + if (r.countries == "*") "everywhere" else r.countries)
                        if (canEdit) Row { TextButton(onClick = { editing = r }, enabled = !busy) { Text("Edit") }; TextButton(onClick = { deleting = r }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) } }
                    }
                }
            }
        }
    }
    if (adding || editing != null) {
        val r = editing
        var name by rememberSaveable(r?.id) { mutableStateOf(r?.name ?: "") }
        var countries by rememberSaveable(r?.id) { mutableStateOf(r?.countries ?: "LB") }
        var rate by rememberSaveable(r?.id) { mutableStateOf(r?.rate?.toBigDecimal()?.stripTrailingZeros()?.toPlainString() ?: "") }
        val value = rate.toDoubleOrNull()?.takeIf { it in 0.0..100.0 }
        AlertDialog(
            onDismissRequest = { adding = false; editing = null }, title = { Text(if (r == null) "Add a tax rate" else "Edit ${r.name}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name (e.g. VAT)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(countries, { countries = it.take(200) }, label = { Text("Country codes (LB, or * for all)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(rate, { rate = it.take(6) }, label = { Text("Rate %") }, singleLine = true, isError = rate.isNotBlank() && value == null, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = { Button(onClick = { vm.save(TaxRateRequest(id = r?.id, name = name.trim(), countries = countries.trim().ifBlank { "*" }, rate = value)); adding = false; editing = null }, enabled = name.isNotBlank() && value != null) { Text("Save") } },
            dismissButton = { TextButton(onClick = { adding = false; editing = null }) { Text("Cancel") } },
        )
    }
    deleting?.let { r -> ConfirmDialog(title = "Delete ${r.name}?", body = "It is no longer added at checkout. Past orders keep the tax they had.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(r.id) }, onDismiss = { deleting = null }) }
}

// ---------- System health ----------

@Composable
fun HealthScreen(onBack: () -> Unit, vm: HealthViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    AdminScreen("System health", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { h ->
            item {
                ConstrainedColumn {
                    SectionCard {
                        Pill(when (h.status) { "critical" -> "Needs attention now"; "warning" -> "Some warnings"; else -> "All good" }, toneOf(h.status))
                        h.generatedAt?.let { MutedText("Checked ${Dates.relative(it)}") }
                        MutedText("Repairs are run from the website.")
                    }
                }
            }
            val ordered = h.checks.sortedBy { when (it.severity) { "critical" -> 0; "warning" -> 1; "info" -> 2; else -> 3 } }
            items(ordered, key = { it.key }) { c ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) { Text(c.label, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall); Pill(c.severity.replaceFirstChar { it.uppercase() }, toneOf(c.severity)) }
                        MutedText(c.message)
                    }
                }
            }
        }
    }
}

private fun toneOf(severity: String) = when (severity) { "critical" -> Tone.Danger; "warning" -> Tone.Warning; "info" -> Tone.Info; else -> Tone.Success }

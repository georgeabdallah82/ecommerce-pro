package com.yallahaul.admin.ui.moreadmin

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Labels
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MetricTile
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.SegmentedChoice
import com.yallahaul.admin.ui.components.TileRow
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.components.openSafely
import com.yallahaul.admin.ui.components.orderTone

// The last admin pages on the phone: Delivery sheet, Drivers, Unfinished checkouts, Wholesale inquiries, Blocked
// numbers, Live visitors, Searches and Customer segments.

@Composable
private fun rememberOpener(): (String) -> Unit {
    val context = LocalContext.current
    return remember(context) { { url: String -> context.openSafely(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } }
}

@Composable
private fun PollWhileOpen(start: () -> Unit, stop: () -> Unit) {
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> when (e) { Lifecycle.Event.ON_RESUME -> start(); Lifecycle.Event.ON_PAUSE -> stop(); else -> {} } }
        owner.lifecycle.addObserver(obs); onDispose { owner.lifecycle.removeObserver(obs); stop() }
    }
}

private fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"

// ---------- Delivery sheet ----------

@Composable
fun DeliveriesScreen(user: AppUser, onBack: () -> Unit, openOrder: (String) -> Unit, vm: DeliveriesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val selected by vm.selected.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("orders.manage")
    val open = rememberOpener()
    var filter by rememberSaveable { mutableStateOf("all") }
    var picking by remember { mutableStateOf<List<String>?>(null) }
    val sheet = (state as? LoadState.Ready)?.data
    AdminScreen("Delivery sheet" + (sheet?.dayLabel?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: ""), onBack, onRefresh = vm::load, busy = busy) {
        Column(Modifier.weight(1f)) {
            LoadedList(state, vm::load) { s ->
                val currency = s.orders.firstOrNull()?.currency ?: s.deliveredToday.firstOrNull()?.currency ?: "USD"
                val out = s.orders.filter { it.status == "SHIPPED" }
                item {
                    ConstrainedColumn {
                        TileRow { m -> MetricTile("To deliver", s.orders.size.toString(), m, caption = "${out.size} out now"); MetricTile("To collect", Money.format(s.orders.sumOf { it.collect }, currency), m, caption = "cash on delivery") }
                        TileRow { m -> MetricTile("Delivered today", s.deliveredToday.size.toString(), m.padding(top = 12.dp)); MetricTile("Collected today", Money.format(s.deliveredToday.sumOf { it.collect }, currency), m.padding(top = 12.dp)) }
                    }
                }
                item {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilterChip(filter == "all", { filter = "all" }, label = { Text("All (${s.orders.size})") })
                        FilterChip(filter == "none", { filter = "none" }, label = { Text("No driver (${s.orders.count { it.driverId == null }})") })
                        s.drivers.forEach { d -> FilterChip(filter == d.id, { filter = d.id }, label = { Text("${d.name} (${s.orders.count { it.driverId == d.id }})") }) }
                    }
                }
                val shown = s.orders.filter { when (filter) { "all" -> true; "none" -> it.driverId == null; else -> it.driverId == filter } }
                if (shown.isEmpty()) item { EmptyView(if (s.orders.isEmpty()) "Nothing to deliver" else "No orders here", if (s.orders.isEmpty()) "Confirmed orders show here until they are delivered." else null) }
                shown.groupBy { it.area }.forEach { (area, orders) ->
                    item(key = "area-$area") { ConstrainedColumn { Text("$area · ${orders.size}", style = MaterialTheme.typography.titleSmall) } }
                    items(orders, key = { it.id }) { o ->
                        ConstrainedColumn {
                            SectionCard {
                                Row(verticalAlignment = Alignment.Top) {
                                    if (canManage) Checkbox(o.id in selected, { vm.toggle(o.id) }, modifier = Modifier.padding(end = 4.dp))
                                    Column(Modifier.weight(1f)) {
                                        Row(verticalAlignment = Alignment.CenterVertically) {
                                            Text("#${o.orderNumber} · ${o.customer}", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                            Pill(Labels.orderStatus(o.status), orderTone(o.status))
                                        }
                                        if (o.address.isNotBlank()) Text(o.address, style = MaterialTheme.typography.bodyMedium)
                                        MutedText(o.items)
                                        Text(if (o.collect > 0) "Collect ${Money.format(o.collect, o.currency)}" else "Paid · nothing to collect", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(top = 4.dp))
                                        MutedText("Driver: " + (s.drivers.firstOrNull { it.id == o.driverId }?.name ?: "none"))
                                    }
                                }
                                Row {
                                    if (o.phone.isNotBlank()) TextButton(onClick = { open("tel:${o.phone.filter { it.isDigit() || it == '+' }}") }) { Text("Call") }
                                    o.mapsUrl?.let { u -> TextButton(onClick = { open(u) }) { Text("Map") } }
                                    TextButton(onClick = { openOrder(o.id) }) { Text("Open order") }
                                    if (canManage && s.drivers.isNotEmpty()) TextButton(onClick = { picking = listOf(o.id) }, enabled = !busy) { Text("Driver") }
                                }
                            }
                        }
                    }
                }
                if (s.drivers.isEmpty()) item { ConstrainedColumn { MutedText("Add drivers under Operations > Drivers to give them orders.") } }
            }
        }
        if (canManage && selected.isNotEmpty()) Surface(tonalElevation = 3.dp) {
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("${plural(selected.size, "order")} chosen", Modifier.weight(1f))
                TextButton(onClick = vm::clear) { Text("Clear") }
                Button(onClick = { picking = selected.toList() }, enabled = !busy && sheet?.drivers?.isNotEmpty() == true) { Text("Give to a driver") }
            }
        }
    }
    picking?.let { ids ->
        AlertDialog(
            onDismissRequest = { picking = null }, title = { Text("Give ${plural(ids.size, "order")} to") },
            text = { LazyColumn {
                items(sheet?.drivers.orEmpty(), key = { it.id }) { d -> TextButton(onClick = { vm.assign(ids, d); picking = null }, modifier = Modifier.fillMaxWidth()) { Text(d.name, Modifier.fillMaxWidth()) } }
                item { HorizontalDivider(); TextButton(onClick = { vm.assign(ids, null); picking = null }, modifier = Modifier.fillMaxWidth()) { Text("No driver", Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.error) } }
            } },
            confirmButton = {}, dismissButton = { TextButton(onClick = { picking = null }) { Text("Cancel") } },
        )
    }
}

// ---------- Drivers ----------

@Composable
fun DriversScreen(user: AppUser, onBack: () -> Unit, vm: DriversViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("orders.manage")
    val context = LocalContext.current
    var editing by remember { mutableStateOf<Driver?>(null) }
    var adding by remember { mutableStateOf(false) }
    var settling by remember { mutableStateOf<Driver?>(null) }
    var relinking by remember { mutableStateOf<Driver?>(null) }
    var removing by remember { mutableStateOf<Driver?>(null) }
    AdminScreen("Drivers", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add a driver") } }) {
        LoadedList(state, vm::load) { drivers ->
            item { ConstrainedColumn { MutedText("Each driver has their own link: their orders, the address, and a button to mark each delivery done.") } }
            if (drivers.isEmpty()) item { EmptyView("No drivers yet", if (canManage) "Add your driver with the + button." else null) }
            items(drivers, key = { it.id }) { d ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(d.name, style = MaterialTheme.typography.titleMedium); if (d.phone.isNotBlank()) MutedText(if (d.phone.all(Char::isDigit)) "+${d.phone}" else d.phone) }
                            Pill(if (d.active) "On" else "Off", if (d.active) Tone.Success else Tone.Neutral)
                        }
                        LabeledValue("Carrying now", if (d.outCount == 0) "Nothing" else "${plural(d.outCount, "order")} · collect ${Money.format(d.outCollect, d.currency)}")
                        LabeledValue("Cash to hand over", Money.format(d.cashTotal, d.currency), emphasize = d.cashTotal > 0)
                        if (d.cash.isNotEmpty()) MutedText(d.cash.joinToString(", ") { "#${it.orderNumber} ${Money.format(it.amount, d.currency)}" })
                        LabeledValue("Delivered (30 days)", d.delivered30.toString())
                        d.expiresAt?.let { MutedText("Link works until ${Dates.date(it)}") }
                        Row {
                            if (canManage && d.cash.isNotEmpty()) TextButton(onClick = { settling = d }, enabled = !busy) { Text("Cash received") }
                            TextButton(onClick = {
                                context.openSafely(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, "Your deliveries: ${d.link}"), "Send the link to ${d.name}"))
                            }, enabled = d.active) { Text("Send link") }
                            if (canManage) TextButton(onClick = { editing = d }, enabled = !busy) { Text("Edit") }
                        }
                        if (canManage) Row {
                            TextButton(onClick = { relinking = d }, enabled = !busy) { Text("New link") }
                            TextButton(onClick = { vm.setActive(d, !d.active) }, enabled = !busy) { Text(if (d.active) "Turn off" else "Turn on") }
                            TextButton(onClick = { removing = d }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    if (adding || editing != null) {
        val d = editing
        var name by rememberSaveable { mutableStateOf(d?.name ?: "") }
        var phone by rememberSaveable { mutableStateOf(d?.phone ?: "") }
        AlertDialog(
            onDismissRequest = { adding = false; editing = null }, title = { Text(if (d == null) "Add a driver" else "Edit ${d.name}") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(60) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(phone, { phone = it.take(40) }, label = { Text("Phone (optional), e.g. 70 123 456") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
            } },
            confirmButton = { Button(onClick = { vm.save(DriverBody(d?.id, name.trim(), phone.trim())); adding = false; editing = null }, enabled = name.isNotBlank()) { Text("Save") } },
            dismissButton = { TextButton(onClick = { adding = false; editing = null }) { Text("Cancel") } },
        )
    }
    settling?.let { d -> ConfirmDialog(title = "Cash received from ${d.name}?", body = "${Money.format(d.cashTotal, d.currency)} from ${d.cash.size} deliver${if (d.cash.size == 1) "y" else "ies"}. Mark it once the cash is in your hands.", confirmLabel = "Cash received", onConfirm = { vm.cashReceived(d) }, onDismiss = { settling = null }) }
    relinking?.let { d -> ConfirmDialog(title = "Make a new link for ${d.name}?", body = "The old link stops working straight away. Send them the new one.", confirmLabel = "New link", onConfirm = { vm.newLink(d) }, onDismiss = { relinking = null }) }
    removing?.let { d -> ConfirmDialog(title = "Remove ${d.name}?", body = "Their orders still on the way go back without a driver. Delivered orders keep their name. Not possible while they still hold cash.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.delete(d) }, onDismiss = { removing = null }) }
}

// ---------- Unfinished checkouts ----------

@Composable
fun UnfinishedScreen(user: AppUser, onBack: () -> Unit, vm: UnfinishedViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("abandonedCheckouts.manage")
    val open = rememberOpener()
    var dismissing by remember { mutableStateOf<UnfinishedCheckout?>(null) }
    AdminScreen("Unfinished checkouts", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { data ->
            item {
                ConstrainedColumn {
                    TileRow { m -> MetricTile("To follow up", data.rows.size.toString(), m); MetricTile("Came back and ordered", data.recovered.toString(), m) }
                    MutedText("People who gave their phone or email at checkout and left without ordering (last ${data.days} days). A short WhatsApp message often brings them back.", Modifier.padding(top = 8.dp))
                }
            }
            if (data.rows.isEmpty()) item { EmptyView("Nothing to follow up") }
            items(data.rows, key = { it.id }) { c ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(c.name?.takeIf { it.isNotBlank() } ?: "No name given", style = MaterialTheme.typography.titleMedium); MutedText(listOfNotNull(c.phone, c.email).joinToString(" · ")) }
                            Text(Money.format(c.subtotal, c.currency), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                        }
                        c.lines.forEach { l -> Text("${l.quantity} × ${l.name}", style = MaterialTheme.typography.bodyMedium) }
                        MutedText(listOfNotNull(c.place, "left ${Dates.relative(c.lastActivity)}").joinToString(" · "))
                        val done = listOfNotNull(c.whatsappAt?.let { "WhatsApp opened ${Dates.relative(it)}" }, if (c.emailSent) "Reminder email sent" + (c.emailSentAt?.let { " ${Dates.relative(it)}" } ?: "") else null)
                        if (done.isNotEmpty()) Pill(done.joinToString(" · "), Tone.Success, Modifier.padding(top = 4.dp))
                        Row(Modifier.horizontalScroll(rememberScrollState())) {
                            c.whatsappUrl?.let { u -> TextButton(onClick = { open(u); if (canManage) vm.whatsappOpened(c) }) { Text(if (c.whatsappAt != null) "WhatsApp again" else "Remind on WhatsApp") } }
                            if (canManage && c.email != null && !c.emailSent) TextButton(onClick = { vm.email(c) }, enabled = !busy) { Text("Send email") }
                            c.mapUrl?.let { u -> TextButton(onClick = { open(u) }) { Text("Map") } }
                            if (canManage) TextButton(onClick = { dismissing = c }, enabled = !busy) { Text("Done", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    dismissing?.let { c -> ConfirmDialog(title = "Take this off the list?", body = "Use it when nothing more needs doing (they ordered by phone, or said no).", confirmLabel = "Take off", onConfirm = { vm.dismiss(c) }, onDismiss = { dismissing = null }) }
}

// ---------- Wholesale inquiries ----------

private val WHOLESALE = listOf("NEW" to "New", "CONTACTED" to "Contacted", "WON" to "Won", "NOT_A_FIT" to "Not a fit")

@Composable
fun WholesaleScreen(user: AppUser, onBack: () -> Unit, vm: WholesaleViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("customers.manage")
    val open = rememberOpener()
    var deleting by remember { mutableStateOf<WholesaleInquiry?>(null) }
    AdminScreen("Wholesale inquiries", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("Shops and offices that asked about buying in quantity. Reply, then set where it stands.") } }
            if (rows.isEmpty()) item { EmptyView("No inquiries yet") }
            items(rows, key = { it.id }) { w ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(w.businessName, style = MaterialTheme.typography.titleMedium); MutedText(listOfNotNull(w.contactName, w.city).joinToString(" · ")) }
                            Pill(WHOLESALE.firstOrNull { it.first == w.status }?.second ?: w.status, when (w.status) { "NEW" -> Tone.Warning; "WON" -> Tone.Success; else -> Tone.Neutral })
                        }
                        w.interest?.takeIf { it.isNotBlank() }?.let { LabeledValue("Interested in", it) }
                        w.message?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp)) }
                        MutedText("${w.email} · ${w.phone} · ${Dates.date(w.createdAt)}")
                        Row {
                            if (w.phone.isNotBlank()) TextButton(onClick = { open("tel:${w.phone.filter { it.isDigit() || it == '+' }}") }) { Text("Call") }
                            if (w.email.isNotBlank()) TextButton(onClick = { open("mailto:${w.email}") }) { Text("Email") }
                            if (canManage) TextButton(onClick = { deleting = w }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                        if (canManage) Row(Modifier.horizontalScroll(rememberScrollState())) { SegmentedChoice(WHOLESALE, w.status, { if (!busy) vm.setStatus(w, it) }) }
                    }
                }
            }
        }
    }
    deleting?.let { w -> ConfirmDialog(title = "Delete the inquiry from ${w.businessName}?", body = "For a test or spam. It is removed for good.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(w) }, onDismiss = { deleting = null }) }
}

// ---------- Blocked numbers ----------

@Composable
fun BlockedScreen(user: AppUser, onBack: () -> Unit, vm: BlockedViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("orders.manage")
    var adding by remember { mutableStateOf(false) }
    var unblocking by remember { mutableStateOf<BlockedPhone?>(null) }
    AdminScreen("Blocked numbers", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Block a number") } }) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("These numbers can't place orders on the website (for example repeated fake orders).") } }
            if (rows.isEmpty()) item { EmptyView("No blocked numbers") }
            items(rows, key = { it.phone }) { p ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(p.phone, style = MaterialTheme.typography.titleMedium); MutedText(listOfNotNull(p.note?.takeIf { it.isNotBlank() }, "blocked ${Dates.date(p.blockedAt)}").joinToString(" · ")) }
                            if (canManage) TextButton(onClick = { unblocking = p }, enabled = !busy) { Text("Unblock") }
                        }
                    }
                }
            }
        }
    }
    if (adding) {
        var phone by rememberSaveable { mutableStateOf("") }
        var note by rememberSaveable { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { adding = false }, title = { Text("Block a number") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(phone, { phone = it.take(40) }, label = { Text("Phone number") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(note, { note = it.take(200) }, label = { Text("Why (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } },
            confirmButton = { Button(onClick = { vm.block(phone.trim(), note.trim().ifBlank { null }); adding = false }, enabled = phone.count { it.isDigit() } >= 6) { Text("Block") } },
            dismissButton = { TextButton(onClick = { adding = false }) { Text("Cancel") } },
        )
    }
    unblocking?.let { p -> ConfirmDialog(title = "Unblock ${p.phone}?", body = "They can place orders again.", confirmLabel = "Unblock", onConfirm = { vm.unblock(p) }, onDismiss = { unblocking = null }) }
}

// ---------- Live visitors ----------

private val STAGES = listOf("browsing" to "Browsing", "product" to "On a product", "cart" to "In the cart", "checkout" to "At checkout", "ordered" to "Ordered")

@Composable
private fun Bar(label: String, value: String, fraction: Float) {
    Column(Modifier.padding(vertical = 4.dp)) {
        Row { Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis); Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold) }
        LinearProgressIndicator(progress = { fraction.coerceIn(0f, 1f) }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp), drawStopIndicator = {})
    }
}

@Composable
fun VisitorsScreen(onBack: () -> Unit, vm: VisitorsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    PollWhileOpen(vm::startPolling, vm::stopPolling)
    AdminScreen("Live visitors", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { (live, today) ->
            item {
                ConstrainedColumn {
                    TileRow { m -> MetricTile("Online now", live.online.toString(), m, caption = "updates every 15 s"); MetricTile("With a cart", live.withCart.toString(), m, caption = Money.format(live.cartValue, live.currency)) }
                    Row(Modifier.horizontalScroll(rememberScrollState()).padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        STAGES.forEach { (k, l) -> live.byStage[k]?.takeIf { it > 0 }?.let { Pill("$l $it", if (k == "checkout" || k == "cart") Tone.Brand else Tone.Neutral) } }
                    }
                }
            }
            if (live.visitors.isEmpty()) item { ConstrainedColumn { SectionCard { MutedText("Nobody is on the store right now.") } } }
            items(live.visitors, key = { it.id }) { v ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(v.page, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Pill(v.stageLabel.ifBlank { v.stage }, if (v.stage == "checkout" || v.stage == "cart") Tone.Brand else Tone.Neutral)
                        }
                        MutedText(listOfNotNull(v.name, v.place, v.source, v.agent).filter { it.isNotBlank() }.joinToString(" · "))
                        MutedText("On the site ${v.onSite} · ${plural(v.pageViews, "page")}" + (if (v.cartItems > 0) " · cart ${v.cartItems} (${Money.format(v.cartValue, live.currency)})" else "") + if (v.cameBefore) " · came before" else "")
                    }
                }
            }
            item {
                ConstrainedColumn {
                    Text("Today", style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 8.dp))
                    TileRow { m -> MetricTile("Visitors", today.visitors.toString(), m, caption = "${today.returningPercent}% came before"); MetricTile("Orders", today.ordersToday.toString(), m, caption = Money.format(today.salesToday, today.currency)) }
                    TileRow { m -> MetricTile("Pages seen", today.pageViews.toString(), m.padding(top = 12.dp), caption = "${today.pagesPerVisit} per visit"); MetricTile("Bought", String.format(java.util.Locale.US, "%.1f%%", today.conversionPercent), m.padding(top = 12.dp), caption = "of visitors") }
                }
            }
            if (today.funnel.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "How far visitors got") {
                    today.funnel.forEach { f -> Bar(STAGES.firstOrNull { it.first == f.stage }?.second ?: f.stage, "${f.count} · ${f.ofAll}%", f.ofAll / 100f) }
                } }
            }
            if (today.topPages.isNotEmpty()) item { ConstrainedColumn { SectionCard(title = "Most seen") { val max = today.topPages.maxOf { it.views }.coerceAtLeast(1); today.topPages.take(8).forEach { p -> Bar(p.title.ifBlank { p.path }, p.views.toString(), p.views / max.toFloat()) } } } }
            if (today.sources.isNotEmpty()) item { ConstrainedColumn { SectionCard(title = "Where they came from") { today.sources.forEach { s -> Bar(s.label ?: s.key, "${s.count} · ${s.percent ?: 0}%", (s.percent ?: 0) / 100f) } } } }
            if (today.devices.isNotEmpty()) item { ConstrainedColumn { SectionCard(title = "Devices") { today.devices.forEach { d -> Bar(d.key.replaceFirstChar { it.uppercase() }, "${d.count} · ${d.percent ?: 0}%", (d.percent ?: 0) / 100f) } } } }
        }
    }
}

// ---------- Searches ----------

@Composable
fun SearchesScreen(onBack: () -> Unit, vm: SearchesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val days by vm.days.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    AdminScreen("Searches", onBack, onRefresh = vm::load, busy = busy) {
        Column(Modifier.padding(horizontal = 16.dp)) { SegmentedChoice(listOf("7" to "7 days", "30" to "30 days", "90" to "90 days"), days.toString(), { vm.setDays(it.toInt()) }, Modifier.padding(bottom = 8.dp)) }
        LoadedList(state, vm::load) { r ->
            item {
                ConstrainedColumn {
                    TileRow { m -> MetricTile("Searches", r.total.toString(), m); MetricTile("Found nothing", r.noResults.toString(), m, caption = if (r.total > 0) "${r.noResults * 100 / r.total}% of searches" else null) }
                }
            }
            if (r.total == 0) item { EmptyView("No searches yet", "What shoppers type into the store's search shows here.") }
            if (r.empty.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Found nothing") {
                    MutedText("A product to add, a spelling to add to the word list on the website, or a name to change.")
                    r.empty.forEach { e -> LabeledValue("“${e.query}”", plural(e.searches, "time")) }
                } }
            }
            if (r.top.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "Most searched") {
                    r.top.forEach { t -> LabeledValue("“${t.query}”", "${plural(t.searches, "time")} · ${t.avgResults.let { if (it % 1.0 == 0.0) it.toInt().toString() else it.toString() }} results") }
                } }
            }
        }
    }
}

// ---------- Customer segments ----------

private fun ruleText(json: kotlinx.serialization.json.Json, ruleJson: String, currency: String): String {
    val rules = runCatching { json.decodeFromString(SegmentRules.serializer(), ruleJson) }.getOrNull()?.conditions.orEmpty()
    if (rules.isEmpty()) return "No conditions"
    val op = mapOf("gte" to "at least", "lte" to "at most", "gt" to "more than", "lt" to "less than", "eq" to "exactly")
    return rules.joinToString(" and ") { c ->
        val v = c.value.content
        when (c.field) {
            "totalSpent" -> "spent ${op[c.operator]} ${v.toDoubleOrNull()?.let { Money.format(it.toLong(), currency) } ?: v}"
            "orderCount" -> "${op[c.operator]} $v orders"
            "lastOrderDaysAgo" -> "last order ${op[c.operator]} $v days ago"
            "accountAgeDays" -> "account ${op[c.operator]} $v days old"
            "tag" -> "tagged “$v”"
            else -> "${c.field} ${op[c.operator] ?: c.operator} $v"
        }
    }.replaceFirstChar { it.uppercase() }
}

@Composable
fun SegmentsScreen(user: AppUser, onBack: () -> Unit, vm: SegmentsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("customerSegments.manage")
    val currency = com.yallahaul.admin.ui.components.LocalStore.current.currency
    val json = remember { kotlinx.serialization.json.Json { ignoreUnknownKeys = true } }
    AdminScreen("Customer segments", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("Groups of customers by what they bought. Segments are made and changed on the website; refresh a count here.") } }
            if (rows.isEmpty()) item { EmptyView("No segments yet") }
            items(rows, key = { it.id }) { s ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(s.name, style = MaterialTheme.typography.titleMedium); s.description?.takeIf { it.isNotBlank() }?.let { MutedText(it) } }
                            Pill(plural(s._count.members, "customer"), Tone.Brand)
                        }
                        Text(ruleText(json, s.ruleJson, currency), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp))
                        if (canManage) OutlinedButton(onClick = { vm.recompute(s) }, enabled = !busy, modifier = Modifier.padding(top = 8.dp)) { Text("Update the count") }
                    }
                }
            }
        }
    }
}

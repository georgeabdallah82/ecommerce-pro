package com.yallahaul.admin.ui.operations

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.AssignmentReturn
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Factory
import androidx.compose.material.icons.outlined.Block
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.RemoveShoppingCart
import androidx.compose.material.icons.outlined.TwoWheeler
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.Inventory
import androidx.compose.material.icons.outlined.SwapHoriz
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.DraftOrder
import com.yallahaul.admin.core.model.PurchaseOrder
import com.yallahaul.admin.core.model.PurchaseOrderPatch
import com.yallahaul.admin.core.model.ReceivedLine
import com.yallahaul.admin.core.model.ReturnRequestRow
import com.yallahaul.admin.core.model.Supplier
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.ReauthPrompt
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes
import com.yallahaul.admin.ui.staff.plural

// Operations: the web admin's Returns, Draft orders, Purchase orders, Transfers and Suppliers pages on the phone.
// Creating a purchase order, a transfer or a draft (picking products) stays on the website for now.

@Composable
fun OperationsHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    data class E(val title: String, val subtitle: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val route: String)
    val entries = buildList {
        if (user.can("returns.view")) add(E("Returns", "Approve, decline, receive and refund", Icons.AutoMirrored.Outlined.AssignmentReturn, Routes.RETURNS))
        if (user.can("orders.view")) add(E("Draft orders", "Invoices for orders taken by phone or WhatsApp", Icons.Outlined.EditNote, Routes.DRAFTS))
        if (user.can("purchaseOrders.view")) add(E("Purchase orders", "Stock ordered from suppliers; receive it here", Icons.Outlined.Inventory, Routes.PURCHASE_ORDERS))
        if (user.can("transfers.view")) add(E("Stock transfers", "Move stock between locations", Icons.Outlined.SwapHoriz, Routes.TRANSFERS))
        if (user.can("inventory.view")) add(E("Suppliers", "Who you buy from, with WhatsApp numbers", Icons.Outlined.Factory, Routes.SUPPLIERS))
        if (user.can("orders.view")) {
            add(E("Delivery sheet", "Today's run by area; give orders to a driver", Icons.Outlined.LocalShipping, Routes.DELIVERIES))
            add(E("Drivers", "Their links, what they carry, cash to hand over", Icons.Outlined.TwoWheeler, Routes.DRIVERS))
        }
        if (user.can("abandonedCheckouts.view")) add(E("Unfinished checkouts", "Left checkout without ordering; remind them", Icons.Outlined.RemoveShoppingCart, Routes.UNFINISHED))
        if (user.can("customers.view")) add(E("Wholesale inquiries", "Shops asking to buy in quantity", Icons.Outlined.Storefront, Routes.WHOLESALE))
        if (user.can("orders.view")) add(E("Blocked numbers", "Phone numbers that can't place orders", Icons.Outlined.Block, Routes.BLOCKED))
    }
    AdminScreen("Operations", onBack) {
        LoadedList(LoadState.Ready(Unit), {}) {
            item {
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                        entries.forEachIndexed { i, e ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                            ListRow(e.title, subtitle = e.subtitle, leading = { IconBadge(e.icon, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(e.route) })
                        }
                    }
                }
            }
        }
    }
}

private fun statusLabel(s: String) = s.lowercase().split('_').joinToString(" ").replaceFirstChar { it.uppercase() }
private fun statusTone(s: String) = when (s) {
    "REQUESTED", "OPEN", "ORDERED", "PENDING", "IN_TRANSIT", "PARTIALLY_RECEIVED" -> Tone.Warning
    "APPROVED", "INVOICE_SENT" -> Tone.Info
    "RECEIVED", "REFUNDED", "COMPLETED" -> Tone.Success
    "REJECTED", "CANCELLED" -> Tone.Neutral
    else -> Tone.Neutral
}

// ---------- Returns ----------

@Composable
fun ReturnsScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: ReturnsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val status by vm.status.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    val canManage = user.can("returns.manage")
    var rejecting by remember { mutableStateOf<ReturnRequestRow?>(null) }
    var receiving by remember { mutableStateOf<ReturnRequestRow?>(null) }
    AdminScreen("Returns", onBack, onRefresh = vm::load, busy = busy) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("REQUESTED" to "To review", "APPROVED" to "Approved", "RECEIVED" to "Received", "REJECTED" to "Declined", "ALL" to "All").forEach { (v, l) ->
                FilterChip(selected = status == v, onClick = { vm.filter(v) }, label = { Text(l) })
            }
        }
        LoadedList(state, vm::load) { rows ->
            if (rows.isEmpty()) item { EmptyView(if (status == "REQUESTED") "No returns to review" else "No returns here") }
            items(rows, key = { it.id }) { r ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("Order #${r.order?.orderNumber ?: "?"}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Pill(statusLabel(r.status), statusTone(r.status))
                        }
                        MutedText((if (r.fromTill) "At the counter · " else "") + (r.reason ?: "No reason given") + " · " + Dates.relative(r.createdAt))
                        r.items.forEach { i -> LabeledValue(r.order?.items?.firstOrNull { it.id == i.orderItemId }?.name ?: "Item", "× ${i.quantity}" + (i.condition?.let { " · ${statusLabel(it)}" } ?: "")) }
                        if (r.refundAmount > 0) LabeledValue("Refunded", Money.format(r.refundAmount, r.order?.currency ?: "USD"))
                        r.notes?.let { MutedText("Note: $it") }
                        Row {
                            r.order?.let { o -> TextButton(onClick = { open(Routes.order(o.id)) }) { Text("Open order") } }
                            if (canManage && r.status == "REQUESTED") TextButton(onClick = { vm.approve(r) }, enabled = !busy) { Text("Approve") }
                            if (canManage && r.status in listOf("REQUESTED", "APPROVED")) {
                                TextButton(onClick = { receiving = r }, enabled = !busy) { Text("Receive") }
                                TextButton(onClick = { rejecting = r }, enabled = !busy) { Text("Decline", color = MaterialTheme.colorScheme.error) }
                            }
                        }
                    }
                }
            }
        }
    }
    rejecting?.let { r ->
        var note by rememberSaveable { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { rejecting = null }, title = { Text("Decline this return?") },
            text = { Column { MutedText("The customer is told by email. Add a reason they will see (optional)."); OutlinedTextField(note, { note = it.take(1000) }, label = { Text("Reason") }, modifier = Modifier.fillMaxWidth()) } },
            confirmButton = { Button(onClick = { vm.reject(r, note.trim().ifBlank { null }); rejecting = null }) { Text("Decline") } },
            dismissButton = { TextButton(onClick = { rejecting = null }) { Text("Cancel") } },
        )
    }
    receiving?.let { r -> ReceiveDialog(r, canRefund = user.can("orders.refund"), onDismiss = { receiving = null }) { cents, restock, conditions -> vm.receive(r, cents, restock, conditions); receiving = null } }
}

@Composable
private fun ReceiveDialog(r: ReturnRequestRow, canRefund: Boolean, onDismiss: () -> Unit, onSave: (Long, Boolean, Map<String, String>) -> Unit) {
    val currency = r.order?.currency ?: "USD"
    var restock by rememberSaveable { mutableStateOf(r.restock) }
    var refund by rememberSaveable { mutableStateOf("") }
    val conditions = remember { mutableStateMapOf<String, String>().apply { r.items.forEach { put(it.id, it.condition ?: "GOOD") } } }
    val cents = if (refund.isBlank()) 0L else Money.parse(refund, currency)
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text("Receive the items") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                r.items.forEach { i ->
                    Text((r.order?.items?.firstOrNull { it.id == i.orderItemId }?.name ?: "Item") + " × ${i.quantity}", style = MaterialTheme.typography.titleSmall)
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("GOOD" to "Good", "OPENED" to "Opened", "DAMAGED" to "Damaged", "MISSING_PARTS" to "Missing parts").forEach { (v, l) -> FilterChip(selected = conditions[i.id] == v, onClick = { conditions[i.id] = v }, label = { Text(l) }) }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) { Text("Put back in stock", Modifier.weight(1f)); Switch(restock, { restock = it }) }
                if (canRefund) {
                    OutlinedTextField(refund, { refund = it.take(12) }, label = { Text("Refund (empty: none)") }, singleLine = true, isError = cents == null, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                    MutedText("Order total ${Money.format(r.order?.grandTotal ?: 0, currency)}. A refund asks you to confirm it's you.")
                } else MutedText("Giving refunds needs the refund permission.")
            }
        },
        confirmButton = { Button(onClick = { onSave(cents ?: 0, restock, conditions.toMap()) }, enabled = cents != null) { Text(if ((cents ?: 0) > 0) "Receive and refund" else "Receive") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ---------- Draft orders ----------

@Composable
fun DraftsScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: DraftsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("orders.manage")
    var confirm by remember { mutableStateOf<Triple<String, String, () -> Unit>?>(null) }
    AdminScreen("Draft orders", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("New drafts are made on the website. Here you send the invoice, turn a draft into an order, or cancel it.") } }
            if (rows.isEmpty()) item { EmptyView("No draft orders") }
            items(rows, key = { it.id }) { d ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(d.orderNumber, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            Pill(if (d.invoiceSentAt != null && d.status == "OPEN") "Invoice sent" else statusLabel(d.status), statusTone(if (d.invoiceSentAt != null && d.status == "OPEN") "INVOICE_SENT" else d.status))
                        }
                        MutedText(listOfNotNull(d.email, d.phone).joinToString(" · ") + " · " + Dates.relative(d.createdAt))
                        d.items.forEach { LabeledValue("${it.quantity} × ${it.name}", Money.format(it.totalPrice, d.currency)) }
                        if (d.shippingTotal > 0) LabeledValue("Delivery", Money.format(d.shippingTotal, d.currency))
                        if (d.discountTotal > 0) LabeledValue("Discount", "− " + Money.format(d.discountTotal, d.currency))
                        LabeledValue("Total", Money.format(d.grandTotal, d.currency), emphasize = true)
                        d.notes?.let { MutedText(it) }
                        if (canManage && d.status in listOf("DRAFT", "OPEN")) Row {
                            TextButton(onClick = { confirm = Triple("Send the invoice?", "${d.email} gets an email with a link to pay ${Money.format(d.grandTotal, d.currency)} by card.") { vm.sendInvoice(d) } }, enabled = !busy) { Text(if (d.invoiceSentAt != null) "Send again" else "Send invoice") }
                            TextButton(onClick = { confirm = Triple("Make it an order?", "A cash-on-delivery order is created with these items, and the stock is held for it.") { vm.complete(d) } }, enabled = !busy) { Text("Make order") }
                            TextButton(onClick = { confirm = Triple("Cancel this draft?", "The invoice link stops working.") { vm.cancel(d) } }, enabled = !busy) { Text("Cancel", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    confirm?.let { (t, b, a) -> ConfirmDialog(title = t, body = b, confirmLabel = "Yes", onConfirm = a, onDismiss = { confirm = null }) }
}

// ---------- Purchase orders ----------

@Composable
fun PurchaseOrdersScreen(user: AppUser, onBack: () -> Unit, vm: PurchaseOrdersViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("purchaseOrders.manage")
    var receiving by remember { mutableStateOf<PurchaseOrder?>(null) }
    var confirm by remember { mutableStateOf<Triple<String, String, () -> Unit>?>(null) }
    AdminScreen("Purchase orders", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { (rows, names) ->
            item { ConstrainedColumn { MutedText("New purchase orders are made on the website. When the goods arrive, receive them here: the stock goes up at the receiving location.") } }
            if (rows.isEmpty()) item { EmptyView("No purchase orders") }
            items(rows, key = { it.id }) { po ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(po.number, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            Pill(statusLabel(po.status), statusTone(po.status))
                        }
                        MutedText(listOfNotNull(po.supplierName, po.location?.name?.let { "to $it" }).joinToString(" · ") + " · " + Dates.relative(po.createdAt))
                        po.items.forEach { i -> LabeledValue(names.of(i.productId, i.variantId), "${i.quantityReceived}/${i.quantityOrdered} · ${Money.format(i.totalCost, po.currency)}") }
                        LabeledValue("Total cost", Money.format(po.totalCost, po.currency), emphasize = true)
                        if (canManage && po.status !in listOf("RECEIVED", "CANCELLED")) Row {
                            if (po.status == "DRAFT") TextButton(onClick = { vm.update(po, PurchaseOrderPatch("ORDERED"), "Marked as ordered") }, enabled = !busy) { Text("Mark ordered") }
                            TextButton(onClick = { receiving = po }, enabled = !busy && po.location != null) { Text("Receive") }
                            TextButton(onClick = { confirm = Triple("Cancel ${po.number}?", "Nothing more is received on it. Stock already received stays.") { vm.update(po, PurchaseOrderPatch("CANCELLED"), "Purchase order cancelled") } }, enabled = !busy) { Text("Cancel", color = MaterialTheme.colorScheme.error) }
                        }
                        if (po.location == null && po.status !in listOf("RECEIVED", "CANCELLED")) MutedText("Set a receiving location on the website before receiving.")
                    }
                }
            }
        }
    }
    val names = (state as? LoadState.Ready)?.data?.second
    receiving?.let { po ->
        val counts = remember(po.id) { mutableStateMapOf<String, String>().apply { po.items.forEach { put(it.id, it.quantityOrdered.toString()) } } }
        val parsed = po.items.associate { it.id to counts[it.id]?.toIntOrNull() }
        val ok = parsed.values.all { it != null && it >= 0 }
        val all = po.items.all { (parsed[it.id] ?: -1) >= it.quantityOrdered }
        AlertDialog(
            onDismissRequest = { receiving = null }, title = { Text("Receive ${po.number}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MutedText("How many of each arrived in total, so far. The stock at ${po.location?.name ?: "the location"} goes up by the new ones.")
                    po.items.forEach { i ->
                        OutlinedTextField(counts[i.id].orEmpty(), { counts[i.id] = it.filter(Char::isDigit).take(6) }, label = { Text("${names?.of(i.productId, i.variantId) ?: "Item"} (of ${i.quantityOrdered})") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
                    }
                }
            },
            confirmButton = { Button(onClick = { vm.update(po, PurchaseOrderPatch(if (all) "RECEIVED" else "PARTIALLY_RECEIVED", po.items.map { ReceivedLine(it.id, parsed[it.id] ?: 0) }), if (all) "Everything received; stock updated" else "Received so far; stock updated"); receiving = null }, enabled = ok) { Text(if (all) "Receive all" else "Receive these") } },
            dismissButton = { TextButton(onClick = { receiving = null }) { Text("Cancel") } },
        )
    }
    confirm?.let { (t, b, a) -> ConfirmDialog(title = t, body = b, confirmLabel = "Yes", destructive = true, onConfirm = a, onDismiss = { confirm = null }) }
}

// ---------- Transfers ----------

@Composable
fun TransfersScreen(user: AppUser, onBack: () -> Unit, vm: TransfersViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("transfers.manage")
    var confirm by remember { mutableStateOf<Triple<String, String, () -> Unit>?>(null) }
    AdminScreen("Stock transfers", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { (rows, names) ->
            item { ConstrainedColumn { MutedText("New transfers are made on the website. Shipping one takes the stock out of the first location; receiving it adds it at the second.") } }
            if (rows.isEmpty()) item { EmptyView("No stock transfers") }
            items(rows, key = { it.id }) { t ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(t.reference, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                            Pill(statusLabel(t.status), statusTone(t.status))
                        }
                        MutedText("${t.fromLocation?.name ?: "?"} → ${t.toLocation?.name ?: "?"} · ${Dates.relative(t.createdAt)}")
                        t.items.forEach { i -> LabeledValue(names.of(i.productId, i.variantId), plural(i.quantity, "unit")) }
                        t.notes?.let { MutedText(it) }
                        if (canManage && t.status !in listOf("RECEIVED", "CANCELLED")) Row {
                            if (t.status != "IN_TRANSIT") TextButton(onClick = { confirm = Triple("Ship ${t.reference}?", "The stock comes out of ${t.fromLocation?.name ?: "the first location"} now.") { vm.setStatus(t, "IN_TRANSIT", "Shipped; stock taken out") } }, enabled = !busy) { Text("Ship") }
                            else TextButton(onClick = { confirm = Triple("Receive ${t.reference}?", "The stock is added at ${t.toLocation?.name ?: "the second location"}.") { vm.setStatus(t, "RECEIVED", "Received; stock added") } }, enabled = !busy) { Text("Receive") }
                            if (t.status != "IN_TRANSIT") TextButton(onClick = { confirm = Triple("Cancel ${t.reference}?", "Nothing moves.") { vm.setStatus(t, "CANCELLED", "Transfer cancelled") } }, enabled = !busy) { Text("Cancel", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    confirm?.let { (t, b, a) -> ConfirmDialog(title = t, body = b, confirmLabel = "Yes", onConfirm = a, onDismiss = { confirm = null }) }
}

// ---------- Suppliers ----------

@Composable
fun SuppliersScreen(user: AppUser, onBack: () -> Unit, vm: SuppliersViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("inventory.manage")
    var editing by remember { mutableStateOf<Pair<Int, Supplier>?>(null) }
    var removing by remember { mutableStateOf<Int?>(null) }
    val list = (state as? LoadState.Ready)?.data.orEmpty()
    AdminScreen("Suppliers", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { editing = -1 to Supplier() }) { Icon(Icons.Rounded.Add, "Add a supplier") } }) {
        LoadedList(state, vm::load) { rows ->
            if (rows.isEmpty()) item { EmptyView("No suppliers yet", "Add who you buy from; the reorder list can message them on WhatsApp.") }
            items(rows.withIndex().toList(), key = { it.index }) { (i, s) ->
                ConstrainedColumn {
                    SectionCard {
                        Text(s.name, style = MaterialTheme.typography.titleMedium)
                        if (s.phone.isNotBlank()) LabeledValue("WhatsApp", "+${s.phone}") else Pill("No WhatsApp number", Tone.Warning)
                        if (s.contact.isNotBlank()) LabeledValue("Contact", s.contact)
                        if (s.note.isNotBlank()) MutedText(s.note)
                        if (canManage) Row { TextButton(onClick = { editing = i to s }, enabled = !busy) { Text("Edit") }; TextButton(onClick = { removing = i }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) } }
                    }
                }
            }
        }
    }
    editing?.let { (index, s) ->
        var name by rememberSaveable { mutableStateOf(s.name) }
        var phone by rememberSaveable { mutableStateOf(s.phone) }
        var contact by rememberSaveable { mutableStateOf(s.contact) }
        var note by rememberSaveable { mutableStateOf(s.note) }
        AlertDialog(
            onDismissRequest = { editing = null }, title = { Text(if (index < 0) "Add a supplier" else "Edit ${s.name}") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(name, { name = it.take(80) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(phone, { phone = it.take(30) }, label = { Text("WhatsApp number (e.g. 70 123 456)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(contact, { contact = it.take(80) }, label = { Text("Contact person") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(note, { note = it.take(300) }, label = { Text("Note") }, modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = { Button(onClick = {
                val next = Supplier(name.trim(), phone.trim(), contact.trim(), note.trim())
                vm.save(if (index < 0) list + next else list.mapIndexed { i, x -> if (i == index) next else x }, if (index < 0) "Supplier added" else "Saved"); editing = null
            }, enabled = name.isNotBlank()) { Text("Save") } },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
        )
    }
    removing?.let { i -> ConfirmDialog(title = "Remove ${list.getOrNull(i)?.name}?", body = "Products keep their vendor name.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.save(list.filterIndexed { j, _ -> j != i }, "Supplier removed") }, onDismiss = { removing = null }) }
}

package com.yallahaul.admin.ui.marketing

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material.icons.outlined.CardGiftcard
import androidx.compose.material.icons.outlined.Event
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Loyalty
import androidx.compose.material.icons.outlined.MarkEmailRead
import androidx.compose.material.icons.outlined.Percent
import androidx.compose.material.icons.outlined.RecordVoiceOver
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.GiftCard
import com.yallahaul.admin.core.model.Influencer
import com.yallahaul.admin.core.model.InfluencerBody
import com.yallahaul.admin.core.model.NewGiftCard
import com.yallahaul.admin.core.model.Occasion
import com.yallahaul.admin.core.model.PayoutBody
import com.yallahaul.admin.core.model.PushCampaign
import com.yallahaul.admin.core.model.QuantityDeal
import com.yallahaul.admin.core.model.QuantityTier
import com.yallahaul.admin.core.model.RewardsConfig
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
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LocalStore
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.SearchField
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes
import java.time.LocalDate

// Marketing: the web admin's Gift cards, Marketing, Push campaigns and Newsletter pages on the phone. Invite a friend
// and Win-back stay on the website for now.

@Composable
fun MarketingHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    data class E(val t: String, val s: String, val i: androidx.compose.ui.graphics.vector.ImageVector, val r: String)
    val entries = buildList {
        if (user.can("giftCards.view")) add(E("Gift cards", "Issue, change the balance, turn off", Icons.Outlined.CardGiftcard, Routes.GIFT_CARDS))
        if (user.can("coupons.view")) {
            add(E("Influencers", "Codes, sales, commission and payments", Icons.Outlined.RecordVoiceOver, Routes.INFLUENCERS))
            add(E("Quantity deals", "Buy 2 or more and save", Icons.Outlined.Percent, Routes.QUANTITY_DEALS))
            add(E("Occasions", "Mother's Day, Eid… with an order-by date", Icons.Outlined.Event, Routes.OCCASIONS))
        }
        if (user.can("customers.view")) add(E("Loyalty rewards", "A discount after every few orders", Icons.Outlined.Loyalty, Routes.REWARDS))
        if (user.can("customers.manage")) add(E("Push notifications", "Send a notification to customers' phones", Icons.Outlined.Campaign, Routes.PUSH))
        if (user.can("customerSegments.view")) add(E("Customer segments", "Groups of customers by what they bought", Icons.Outlined.Groups, Routes.SEGMENTS))
        if (user.can("customers.view")) add(E("Newsletter", "Who signed up for emails", Icons.Outlined.MarkEmailRead, Routes.NEWSLETTER))
    }
    AdminScreen("Marketing", onBack) {
        LoadedList(LoadState.Ready(Unit), {}) {
            item {
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                        entries.forEachIndexed { i, e ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                            ListRow(e.t, subtitle = e.s, leading = { IconBadge(e.i, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(e.r) })
                        }
                    }
                }
            }
            item { ConstrainedColumn { MutedText("Discount codes are under More > Discounts. Invite a friend and Win-back are on the website.") } }
        }
    }
}

// ---------- Gift cards ----------

@Composable
fun GiftCardsScreen(user: AppUser, onBack: () -> Unit, vm: GiftCardsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val issued by vm.issued.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("giftCards.manage")
    val currency = LocalStore.current.currency
    var issuing by remember { mutableStateOf(false) }
    var adjusting by remember { mutableStateOf<GiftCard?>(null) }
    var disabling by remember { mutableStateOf<GiftCard?>(null) }
    val clipboard = LocalClipboardManager.current
    AdminScreen("Gift cards", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { issuing = true }) { Icon(Icons.Rounded.Add, "Issue a gift card") } }) {
        Column(Modifier.padding(horizontal = 16.dp)) { SearchField(query, vm::search, "Code or last 4", onSearch = vm::load) }
        LoadedList(state, vm::load) { cards ->
            if (cards.isEmpty()) item { EmptyView("No gift cards") }
            items(cards, key = { it.id }) { c ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(c.code.ifBlank { "•••• ${c.last4}" }, style = MaterialTheme.typography.titleMedium)
                                if (c.code.isNotBlank()) TextButton(onClick = { clipboard.setText(AnnotatedString(c.code)); vm.copied() }, contentPadding = PaddingValues(0.dp)) { Text("Copy code") }
                            }
                            Pill(c.status.lowercase().replaceFirstChar { it.uppercase() }, when (c.status) { "ACTIVE" -> Tone.Success; "EXPIRED" -> Tone.Warning; else -> Tone.Neutral })
                        }
                        LabeledValue("Balance", "${Money.format(c.balance, c.currency)} of ${Money.format(c.initialAmount, c.currency)}", emphasize = true)
                        MutedText((c.note?.let { "$it · " } ?: "") + "Issued ${Dates.date(c.createdAt)}" + (c.expiresAt?.let { " · expires ${Dates.date(it)}" } ?: ""))
                        if (canManage && c.status != "EXPIRED") Row {
                            TextButton(onClick = { adjusting = c }, enabled = !busy) { Text("Change balance") }
                            TextButton(onClick = { if (c.status == "ACTIVE") disabling = c else vm.setStatus(c, "ACTIVE") }, enabled = !busy) { Text(if (c.status == "ACTIVE") "Turn off" else "Turn on") }
                        }
                    }
                }
            }
        }
    }
    if (issuing) {
        var amount by rememberSaveable { mutableStateOf("") }
        var note by rememberSaveable { mutableStateOf("") }
        val cents = Money.parse(amount, currency)
        AlertDialog(
            onDismissRequest = { issuing = false }, title = { Text("Issue a gift card") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(amount, { amount = it.take(10) }, label = { Text("Amount") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                    OutlinedTextField(note, { note = it.take(200) }, label = { Text("Note (who it is for)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                    MutedText("A code is made for it automatically.")
                }
            },
            confirmButton = { Button(onClick = { vm.issue(NewGiftCard(cents!!, note.trim().ifBlank { null })); issuing = false }, enabled = cents != null && cents > 0) { Text("Issue") } },
            dismissButton = { TextButton(onClick = { issuing = false }) { Text("Cancel") } },
        )
    }
    adjusting?.let { c ->
        var amount by rememberSaveable { mutableStateOf("") }
        val cents = Money.parse(amount, c.currency)
        AlertDialog(
            onDismissRequest = { adjusting = null }, title = { Text("New balance") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MutedText("Now ${Money.format(c.balance, c.currency)}; it can go from 0 up to ${Money.format(c.initialAmount, c.currency)}.")
                    OutlinedTextField(amount, { amount = it.take(10) }, label = { Text("New balance") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                }
            },
            confirmButton = { Button(onClick = { vm.adjust(c, cents!! - c.balance); adjusting = null }, enabled = cents != null && cents in 0..c.initialAmount && cents != c.balance) { Text("Save") } },
            dismissButton = { TextButton(onClick = { adjusting = null }) { Text("Cancel") } },
        )
    }
    disabling?.let { c -> ConfirmDialog(title = "Turn off the card ending ${c.last4}?", body = "It can't be used at checkout until you turn it back on.", confirmLabel = "Turn off", destructive = true, onConfirm = { vm.setStatus(c, "DISABLED") }, onDismiss = { disabling = null }) }
    issued?.let { code ->
        AlertDialog(
            onDismissRequest = vm::dismissIssued, title = { Text("Gift card code") },
            text = { Column { Text(code, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold); MutedText("Share it with the customer. It also stays in the list.") } },
            confirmButton = { Button(onClick = { clipboard.setText(AnnotatedString(code)); vm.dismissIssued() }) { Text("Copy and close") } },
        )
    }
}

// ---------- Influencers ----------

@Composable
fun InfluencersScreen(user: AppUser, onBack: () -> Unit, vm: InfluencersViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("coupons.manage")
    var editing by remember { mutableStateOf<Influencer?>(null) }
    var adding by remember { mutableStateOf(false) }
    var paying by remember { mutableStateOf<Influencer?>(null) }
    var removing by remember { mutableStateOf<Influencer?>(null) }
    AdminScreen("Influencers", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add an influencer") } }) {
        LoadedList(state, vm::load) { data ->
            val c = data.currency
            if (data.rows.isEmpty()) item { EmptyView("No influencers yet", "Give someone a code: their followers get a discount and they earn a commission on delivered orders.") }
            else if (canManage) item { ConstrainedColumn { MutedText("Someone with orders or payments can't be removed; edit them and turn their code off instead.") } }
            items(data.rows, key = { it.id }) { i ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(i.name, style = MaterialTheme.typography.titleMedium); MutedText(listOf(i.handle, i.phone).filter { it.isNotBlank() }.joinToString(" · ")) }
                            Pill(i.code, if (i.isActive) Tone.Brand else Tone.Neutral)
                        }
                        MutedText("Followers get ${i.customerPercent.fmt()}% off · commission ${i.commissionPercent.fmt()}%" + if (!i.isActive) " · paused" else "")
                        LabeledValue("Orders (delivered)", "${i.stats.orders} (${i.stats.delivered})")
                        LabeledValue("Delivered sales", Money.format(i.stats.sales, c))
                        LabeledValue("Earned · paid", "${Money.format(i.stats.earned, c)} · ${Money.format(i.stats.paid, c)}")
                        LabeledValue("Owed now", Money.format(i.stats.owed, c), emphasize = true)
                        if (i.stats.waiting > 0) MutedText("${Money.format(i.stats.waiting, c)} more once ${Money.format(i.stats.waitingSales, c)} of orders are delivered.")
                        if (i.stats.overpaid > 0) Pill("Paid ${Money.format(i.stats.overpaid, c)} more than earned", Tone.Warning)
                        if (canManage) Row {
                            TextButton(onClick = { paying = i }, enabled = !busy && i.stats.owed > 0) { Text("Write a payment") }
                            TextButton(onClick = { editing = i }, enabled = !busy) { Text("Edit") }
                            if (i.stats.orders == 0 && i.stats.paid == 0L) TextButton(onClick = { removing = i }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    if (adding || editing != null) InfluencerDialog(editing, onDismiss = { adding = false; editing = null }) { vm.save(it); adding = false; editing = null }
    paying?.let { i ->
        val currency = (state as? LoadState.Ready)?.data?.currency ?: "USD"
        var amount by rememberSaveable { mutableStateOf(Money.toInput(i.stats.owed, currency)) }
        var note by rememberSaveable { mutableStateOf("") }
        val cents = Money.parse(amount, currency)
        AlertDialog(
            onDismissRequest = { paying = null }, title = { Text("Payment to ${i.name}") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MutedText("Write down money you already paid them. Owed now: ${Money.format(i.stats.owed, currency)}.")
                OutlinedTextField(amount, { amount = it.take(10) }, label = { Text("Amount paid") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(note, { note = it.take(200) }, label = { Text("Note (e.g. Whish)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } },
            confirmButton = { Button(onClick = { vm.payout(PayoutBody(i.id, cents!!, note.trim().ifBlank { null })); paying = null }, enabled = cents != null && cents > 0) { Text("Save") } },
            dismissButton = { TextButton(onClick = { paying = null }) { Text("Cancel") } },
        )
    }
    removing?.let { i -> ConfirmDialog(title = "Remove ${i.name}?", body = "Their code ${i.code} stops working and they leave the list.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.delete(i.id) }, onDismiss = { removing = null }) }
}

private fun Double.fmt() = toBigDecimal().stripTrailingZeros().toPlainString()

@Composable
private fun InfluencerDialog(i: Influencer?, onDismiss: () -> Unit, onSave: (InfluencerBody) -> Unit) {
    var name by rememberSaveable { mutableStateOf(i?.name ?: "") }
    var handle by rememberSaveable { mutableStateOf(i?.handle ?: "") }
    var phone by rememberSaveable { mutableStateOf(i?.phone ?: "") }
    var code by rememberSaveable { mutableStateOf(i?.code ?: "") }
    var off by rememberSaveable { mutableStateOf(i?.customerPercent?.fmt() ?: "10") }
    var commission by rememberSaveable { mutableStateOf(i?.commissionPercent?.fmt() ?: "10") }
    var notes by rememberSaveable { mutableStateOf(i?.notes ?: "") }
    var active by rememberSaveable { mutableStateOf(i?.isActive ?: true) }
    val offV = off.toIntOrNull()?.takeIf { it in 1..50 }; val comV = commission.toIntOrNull()?.takeIf { it in 0..50 }
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(if (i == null) "Add an influencer" else "Edit ${i.name}") },
        text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(name, { name = it.take(80) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(handle, { handle = it.take(80) }, label = { Text("Handle (e.g. @name)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(phone, { phone = it.take(30) }, label = { Text("WhatsApp number") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
            if (i == null) OutlinedTextField(code, { code = it.uppercase().filter { ch -> ch.isLetterOrDigit() }.take(20) }, label = { Text("Code (e.g. NOUR10)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(off, { off = it.filter(Char::isDigit).take(2) }, label = { Text("Followers get % off (1-50)") }, singleLine = true, isError = off.isNotEmpty() && offV == null, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
            OutlinedTextField(commission, { commission = it.filter(Char::isDigit).take(2) }, label = { Text("Commission % (0-50)") }, singleLine = true, isError = commission.isNotEmpty() && comV == null, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
            OutlinedTextField(notes, { notes = it.take(500) }, label = { Text("Notes") }, modifier = Modifier.fillMaxWidth())
            if (i != null) Row(verticalAlignment = Alignment.CenterVertically) { Text("Code works", Modifier.weight(1f)); Switch(active, { active = it }) }
        } },
        confirmButton = { Button(onClick = { onSave(InfluencerBody(i?.id, name.trim(), handle.trim(), phone.trim(), if (i == null) code else null, offV!!.toDouble(), comV!!.toDouble(), notes.trim(), if (i == null) null else active)) }, enabled = name.isNotBlank() && offV != null && comV != null && (i != null || code.length >= 3)) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

// ---------- Quantity deals ----------

@Composable
fun QuantityDealsScreen(user: AppUser, onBack: () -> Unit, vm: QuantityDealsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("coupons.manage")
    val currency = LocalStore.current.currency
    var adding by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<QuantityDeal?>(null) }
    AdminScreen("Quantity deals", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }) { Icon(Icons.Rounded.Add, "Add a deal") } }) {
        LoadedList(state, vm::load) { config ->
            item {
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text("Quantity deals on", style = MaterialTheme.typography.titleMedium); MutedText("Off: no deal applies, whatever is below.") }
                            Switch(config.enabled, { vm.save(config.copy(enabled = it), if (it) "Deals on" else "Deals off") }, enabled = canManage && !busy)
                        }
                    }
                }
            }
            if (config.deals.isEmpty()) item { EmptyView("No deals yet") }
            items(config.deals, key = { it.id }) { d ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(d.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            Switch(d.active, { on -> vm.save(config.copy(deals = config.deals.map { if (it.id == d.id) it.copy(active = on) else it }), "Saved") }, enabled = canManage && !busy)
                        }
                        MutedText(if (d.scope == "all") "All products" else "${d.productIds.size} chosen products (chosen on the website)")
                        d.tiers.sortedBy { it.quantity }.forEach { t -> LabeledValue("Buy ${t.quantity} or more", if (t.kind == "percent") "${t.value.toBigDecimal().stripTrailingZeros().toPlainString()}% off" else "${Money.format(t.value.toLong(), currency)} for ${t.quantity}") }
                        if (canManage) TextButton(onClick = { removing = d }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        }
    }
    val config = (state as? LoadState.Ready)?.data
    if (adding && config != null) {
        var name by rememberSaveable { mutableStateOf("Buy more, save more") }
        var q1 by rememberSaveable { mutableStateOf("2") }; var p1 by rememberSaveable { mutableStateOf("10") }
        var q2 by rememberSaveable { mutableStateOf("3") }; var p2 by rememberSaveable { mutableStateOf("15") }
        val tiers = listOfNotNull(
            q1.toIntOrNull()?.takeIf { it in 2..99 }?.let { q -> p1.toIntOrNull()?.takeIf { it in 1..90 }?.let { QuantityTier(q, "percent", it.toDouble()) } },
            q2.toIntOrNull()?.takeIf { it in 2..99 }?.let { q -> p2.toIntOrNull()?.takeIf { it in 1..90 }?.let { QuantityTier(q, "percent", it.toDouble()) } },
        ).distinctBy { it.quantity }
        val firstOk = tiers.any { it.quantity == q1.toIntOrNull() }
        val secondOk = (q2.isBlank() && p2.isBlank()) || tiers.any { it.quantity == q2.toIntOrNull() && q2 != q1 }
        AlertDialog(
            onDismissRequest = { adding = false }, title = { Text("Add a deal on all products") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(60) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(q1, { q1 = it.filter(Char::isDigit).take(3) }, label = { Text("Buy") }, singleLine = true, modifier = Modifier.weight(1f))
                    OutlinedTextField(p1, { p1 = it.filter(Char::isDigit).take(2) }, label = { Text("% off") }, singleLine = true, modifier = Modifier.weight(1f))
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(q2, { q2 = it.filter(Char::isDigit).take(3) }, label = { Text("Buy") }, singleLine = true, modifier = Modifier.weight(1f))
                    OutlinedTextField(p2, { p2 = it.filter(Char::isDigit).take(2) }, label = { Text("% off (optional)") }, singleLine = true, modifier = Modifier.weight(1f))
                }
                MutedText("Buy 2 to 99, 1 to 90% off. Leave the second row empty for one step. Deals on chosen products are made on the website.")
            } },
            confirmButton = { Button(onClick = { vm.save(config.copy(deals = config.deals + QuantityDeal("d${System.currentTimeMillis().toString(36)}", name.trim(), true, "all", emptyList(), tiers)), "Deal added"); adding = false }, enabled = name.isNotBlank() && firstOk && secondOk) { Text("Add") } },
            dismissButton = { TextButton(onClick = { adding = false }) { Text("Cancel") } },
        )
    }
    removing?.let { d -> if (config != null) ConfirmDialog(title = "Remove ${d.name}?", body = "Carts stop getting this deal straight away.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.save(config.copy(deals = config.deals.filter { it.id != d.id }), "Deal removed") }, onDismiss = { removing = null }) }
}

// ---------- Occasions ----------

@Composable
fun OccasionsScreen(user: AppUser, onBack: () -> Unit, vm: OccasionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("coupons.manage")
    var editing by remember { mutableStateOf<Pair<Int, Occasion>?>(null) }
    var removing by remember { mutableStateOf<Occasion?>(null) }
    val list = (state as? LoadState.Ready)?.data.orEmpty()
    AdminScreen("Occasions", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { editing = -1 to Occasion() }) { Icon(Icons.Rounded.Add, "Add an occasion") } }) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("The store shows a banner from the \"show from\" day: \"Order by … to get it for …\".") } }
            if (rows.isEmpty()) item { EmptyView("No occasions") }
            items(rows.withIndex().toList(), key = { it.value.id.ifBlank { it.index.toString() } }) { (idx, o) ->
                ConstrainedColumn {
                    SectionCard {
                        Text(o.name + if (o.nameAr.isNotBlank()) " · ${o.nameAr}" else "", style = MaterialTheme.typography.titleMedium)
                        LabeledValue("Day", Dates.dayLabel(o.date))
                        LabeledValue("Order by", Dates.dayLabel(o.orderBy))
                        LabeledValue("Banner from", Dates.dayLabel(o.showFrom))
                        if (o.link.isNotBlank()) LabeledValue("Link", o.link)
                        if (canManage) Row { TextButton(onClick = { editing = idx to o }, enabled = !busy) { Text("Edit") }; TextButton(onClick = { removing = o }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) } }
                    }
                }
            }
        }
    }
    editing?.let { (idx, o) ->
        var name by rememberSaveable { mutableStateOf(o.name) }
        var nameAr by rememberSaveable { mutableStateOf(o.nameAr) }
        var date by rememberSaveable { mutableStateOf(o.date) }
        var orderBy by rememberSaveable { mutableStateOf(o.orderBy) }
        var showFrom by rememberSaveable { mutableStateOf(o.showFrom) }
        var link by rememberSaveable { mutableStateOf(o.link.ifBlank { "/shop" }) }
        val ok = name.isNotBlank() && listOf(date, orderBy, showFrom).all { runCatching { LocalDate.parse(it) }.isSuccess }
        AlertDialog(
            onDismissRequest = { editing = null }, title = { Text(if (idx < 0) "Add an occasion" else "Edit ${o.name}") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(60) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(nameAr, { nameAr = it.take(60) }, label = { Text("Name in Arabic (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(date, { date = it.take(10) }, label = { Text("Day (YYYY-MM-DD)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(orderBy, { orderBy = it.take(10) }, label = { Text("Order by (YYYY-MM-DD)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(showFrom, { showFrom = it.take(10) }, label = { Text("Show the banner from (YYYY-MM-DD)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(link, { link = it.take(200) }, label = { Text("Link (a page of the store, e.g. /shop)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } },
            confirmButton = { Button(onClick = {
                val next = o.copy(name = name.trim(), nameAr = nameAr.trim(), date = date, orderBy = orderBy, showFrom = showFrom, link = link.trim())
                vm.save(if (idx < 0) list + next else list.mapIndexed { i, x -> if (i == idx) next else x }, if (idx < 0) "Occasion added" else "Saved"); editing = null
            }, enabled = ok) { Text("Save") } },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
        )
    }
    removing?.let { o -> ConfirmDialog(title = "Remove ${o.name}?", body = "Its banner stops showing.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.save(list.filter { it !== o }, "Occasion removed") }, onDismiss = { removing = null }) }
}

// ---------- Loyalty rewards ----------

@Composable
fun RewardsScreen(user: AppUser, onBack: () -> Unit, vm: RewardsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("coupons.manage")
    AdminScreen("Loyalty rewards", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { c ->
            item {
                ConstrainedColumn {
                    var enabled by remember(c) { mutableStateOf(c.enabled) }
                    var every by remember(c) { mutableStateOf(c.everyOrders.toString()) }
                    var percent by remember(c) { mutableStateOf(c.percent.toString()) }
                    var days by remember(c) { mutableStateOf(c.days.toString()) }
                    val e = every.toIntOrNull()?.takeIf { it in 2..50 }; val p = percent.toIntOrNull()?.takeIf { it in 1..50 }; val d = days.toIntOrNull()?.takeIf { it in 7..365 }
                    val next = if (e != null && p != null && d != null) RewardsConfig(enabled, e, p, d) else null
                    SectionCard {
                        MutedText("After every few delivered orders, a customer gets a personal discount code by WhatsApp. The list of customers due a code is on the website.")
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(vertical = 8.dp)) { Text("Rewards on", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge); Switch(enabled, { enabled = it }, enabled = canManage) }
                        OutlinedTextField(every, { every = it.filter(Char::isDigit).take(3) }, label = { Text("Every … orders (2-50)") }, singleLine = true, enabled = canManage, isError = e == null, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(percent, { percent = it.filter(Char::isDigit).take(3) }, label = { Text("% off (1-50)") }, singleLine = true, enabled = canManage, isError = p == null, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                        OutlinedTextField(days, { days = it.filter(Char::isDigit).take(4) }, label = { Text("The code works for … days (7-365)") }, singleLine = true, enabled = canManage, isError = d == null, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                        if (canManage) Button(onClick = { vm.save(next!!) }, enabled = !busy && next != null && next != c, modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) { Text("Save") }
                    }
                }
            }
        }
    }
}

// ---------- Push notifications ----------

@Composable
fun PushScreen(onBack: () -> Unit, vm: PushViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val result by vm.result.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    var confirm by remember { mutableStateOf<PushCampaign?>(null) }
    AdminScreen("Push notifications", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { s ->
            item {
                ConstrainedColumn {
                    SectionCard {
                        LabeledValue("Customers who allowed notifications", s.subscribers.toString(), emphasize = true)
                        if (!s.configured) Pill("Notifications are not set up on the server", Tone.Warning)
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                            Column(Modifier.weight(1f)) { Text("Ask visitors to allow notifications", style = MaterialTheme.typography.bodyLarge) }
                            Switch(s.askVisitors, { vm.setAsk(it) }, enabled = !busy)
                        }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    var title by rememberSaveable { mutableStateOf("") }
                    var body by rememberSaveable { mutableStateOf("") }
                    var url by rememberSaveable { mutableStateOf("/shop") }
                    SectionCard(title = "Send a notification") {
                        OutlinedTextField(title, { title = it.take(60) }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(body, { body = it.take(180) }, label = { Text("Message") }, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                        OutlinedTextField(url, { url = it.take(200) }, label = { Text("Opens (a page of the store, e.g. /shop)") }, singleLine = true, isError = url.isNotBlank() && !url.startsWith("/"), modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                        Button(onClick = { confirm = PushCampaign(title.trim(), body.trim(), url.trim().ifBlank { null }) }, enabled = !busy && s.configured && s.subscribers > 0 && title.isNotBlank() && body.isNotBlank() && (url.isBlank() || url.startsWith("/")), modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) { Text("Send to ${s.subscribers} customers") }
                    }
                }
            }
        }
    }
    confirm?.let { c -> ConfirmDialog(title = "Send now?", body = "\"${c.title}\" goes to every customer who allowed notifications. It can't be taken back.", confirmLabel = "Send", onConfirm = { vm.send(c) }, onDismiss = { confirm = null }) }
    result?.let { r -> AlertDialog(onDismissRequest = vm::dismissResult, title = { Text("Sent") }, text = { Text("Delivered to ${r.sent}" + if (r.failed > 0) "; ${r.failed} could not be reached (they turned notifications off)." else ".") }, confirmButton = { TextButton(onClick = vm::dismissResult) { Text("OK") } }) }
}

// ---------- Newsletter ----------

@Composable
fun NewsletterScreen(user: AppUser, onBack: () -> Unit, vm: NewsletterViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    var removing by remember { mutableStateOf<String?>(null) }
    AdminScreen("Newsletter", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("${rows.size} signed up. The list can be downloaded as a spreadsheet on the website.") } }
            if (rows.isEmpty()) item { EmptyView("No sign-ups yet") }
            items(rows, key = { it.email }) { s ->
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(0.dp)) {
                        ListRow(s.email, subtitle = "Since ${Dates.date(s.subscribedAt)}" + (s.source?.let { " · $it" } ?: ""), trailing = { if (user.can("customers.manage")) TextButton(onClick = { removing = s.email }, enabled = !busy) { Text("Remove") } })
                    }
                }
            }
        }
    }
    removing?.let { e -> ConfirmDialog(title = "Remove $e?", body = "They stop getting the newsletter.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.remove(e) }, onDismiss = { removing = null }) }
}

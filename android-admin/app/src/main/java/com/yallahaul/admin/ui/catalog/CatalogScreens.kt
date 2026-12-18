package com.yallahaul.admin.ui.catalog

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CollectionsBookmark
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.ErrorView
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadingView
import com.yallahaul.admin.ui.components.LocalStore
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RemoteImage
import com.yallahaul.admin.ui.components.SearchField
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.SegmentedChoice
import com.yallahaul.admin.ui.components.Tone

// Products > Collections and Products > Bundles on the phone.

// ---------- Product picker (shared) ----------

/** Full-screen search of the catalogue. [multi]: tick several and add them together; otherwise one tap picks. */
@Composable
fun ProductPicker(title: String, multi: Boolean, exclude: Set<String> = emptySet(), onDismiss: () -> Unit, onPick: (List<ProductRow>) -> Unit, vm: ProductPickerViewModel = hiltViewModel()) {
    val query by vm.query.collectAsStateWithLifecycle()
    val results by vm.results.collectAsStateWithLifecycle()
    val chosen = remember { mutableStateListOf<ProductRow>() }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize()) {
            Column {
                TopAppBar(
                    title = { Text(title) },
                    navigationIcon = { IconButton(onClick = onDismiss) { Icon(Icons.Rounded.Close, "Close") } },
                    actions = { if (multi) TextButton(onClick = { onPick(chosen.toList()) }, enabled = chosen.isNotEmpty()) { Text("Add ${chosen.size.takeIf { it > 0 } ?: ""}".trim()) } },
                )
                Column(Modifier.padding(horizontal = 16.dp)) { SearchField(query, vm::search, "Product name or SKU") }
                when (val r = results) {
                    is LoadState.Loading -> LoadingView()
                    is LoadState.Failed -> ErrorView(r.error, onRetry = { vm.search(query) })
                    is LoadState.Ready -> if (r.data.isEmpty()) EmptyView("No products found") else LazyColumn(contentPadding = PaddingValues(vertical = 8.dp)) {
                        items(r.data, key = { it.id }) { p ->
                            val taken = p.id in exclude
                            Row(
                                Modifier.fillMaxWidth().clickable(enabled = !taken) { if (multi) { if (chosen.any { it.id == p.id }) chosen.removeAll { it.id == p.id } else chosen.add(p) } else onPick(listOf(p)) }.padding(horizontal = 16.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                if (multi) Checkbox(taken || chosen.any { it.id == p.id }, null, enabled = !taken, modifier = Modifier.padding(end = 8.dp))
                                RemoteImage(p.images.firstOrNull()?.url, null, size = 44.dp)
                                Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                    Text(p.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
                                    MutedText(listOfNotNull(p.sku.takeIf { it.isNotBlank() }, Money.format(p.basePrice, LocalStore.current.currency), if (p.variants.isNotEmpty()) "${p.variants.size} options" else null, if (taken) "already added" else null).joinToString(" · "))
                                }
                                if (p.status != "ACTIVE") Pill(p.status.lowercase().replaceFirstChar { it.uppercase() }, Tone.Neutral)
                            }
                        }
                    }
                }
            }
        }
    }
}

// ---------- Collections ----------

@Composable
fun CollectionsScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: CollectionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val status by vm.status.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val created by vm.created.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    LaunchedEffect(created) { created?.let { vm.opened(); open(it) } }
    val canManage = user.can("collections.manage")
    var adding by remember { mutableStateOf(false) }
    AdminScreen("Collections", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { adding = true }, modifier = Modifier.testTag("add-collection")) { Icon(Icons.Rounded.Add, "New collection") } }) {
        val counts = (state as? LoadState.Ready)?.data?.counts
        Column(Modifier.padding(horizontal = 16.dp)) {
            SearchField(query, vm::search, "Collection name", onSearch = vm::load)
            SegmentedChoice(listOf("ALL" to "All${counts?.let { " (${it.all})" } ?: ""}", "ACTIVE" to "Shown${counts?.let { " (${it.active})" } ?: ""}", "INACTIVE" to "Hidden${counts?.let { " (${it.inactive})" } ?: ""}"), status, vm::setStatus, Modifier.padding(vertical = 8.dp))
        }
        LoadedList(state, vm::load) { data ->
            if (data.rows.isEmpty()) item { EmptyView("No collections", "Collections group products on the store, like \"New in\" or \"Gifts\".") }
            items(data.rows, key = { it.id }) { c ->
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(12.dp), modifier = Modifier.clickable { open(c.id) }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            RemoteImage(c.imageUrl, null, size = 56.dp)
                            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                Text(c.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                MutedText("/collections/${c.slug} · ${c._count.products} product${if (c._count.products == 1) "" else "s"}")
                            }
                            Pill(if (c.isActive) "Shown" else "Hidden", if (c.isActive) Tone.Success else Tone.Neutral)
                        }
                        if (canManage) Row {
                            TextButton(onClick = { vm.setVisible(c, !c.isActive) }, enabled = !busy) { Text(if (c.isActive) "Hide" else "Show on the store") }
                            TextButton(onClick = { vm.duplicate(c) }, enabled = !busy) { Text("Duplicate") }
                        }
                    }
                }
            }
        }
    }
    if (adding) {
        var name by rememberSaveable { mutableStateOf("") }
        var description by rememberSaveable { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { adding = false }, title = { Text("New collection") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(description, { description = it.take(2000) }, label = { Text("Description (optional)") }, minLines = 2, modifier = Modifier.fillMaxWidth())
                MutedText("It opens next, to add products. It shows on the store straight away; hide it there if it isn't ready.")
            } },
            confirmButton = { Button(onClick = { vm.create(name.trim(), description.trim().ifBlank { null }); adding = false }, enabled = name.isNotBlank()) { Text("Make it") } },
            dismissButton = { TextButton(onClick = { adding = false }) { Text("Cancel") } },
        )
    }
}

@Composable
fun CollectionEditorScreen(user: AppUser, onBack: () -> Unit, vm: CollectionEditorViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val form by vm.form.collectAsStateWithLifecycle()
    val dirty by vm.dirty.collectAsStateWithLifecycle()
    val deleted by vm.deleted.collectAsStateWithLifecycle()
    val uploading by vm.uploading.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    LaunchedEffect(deleted) { if (deleted) onBack() }
    val canManage = user.can("collections.manage")
    val canPick = user.can("products.view")
    var picking by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    val back = { if (dirty && canManage) leaving = true else onBack() }
    BackHandler(enabled = dirty && canManage) { leaving = true }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let(vm::uploadImage) }
    val currency = LocalStore.current.currency
    AdminScreen(form?.name?.ifBlank { null } ?: "Collection", back, onRefresh = if (dirty) null else vm::load, busy = busy) {
        Column(Modifier.weight(1f)) {
            when {
                form == null && state is LoadState.Failed -> ErrorView((state as LoadState.Failed).error, onRetry = vm::load)
                form == null -> LoadingView()
                else -> LoadedList(state, vm::load) { _ ->
                    val f = form!!
                    item {
                        ConstrainedColumn {
                            SectionCard {
                                OutlinedTextField(f.name, { v -> vm.edit { it.copy(name = v.take(120)) } }, label = { Text("Name") }, singleLine = true, enabled = canManage, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(f.description, { v -> vm.edit { it.copy(description = v.take(2000)) } }, label = { Text("Description") }, minLines = 2, enabled = canManage, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 8.dp)) {
                                    Column(Modifier.weight(1f)) { Text("Shown on the store"); MutedText("/collections/${f.slug}") }
                                    Switch(f.isActive, { v -> vm.edit { it.copy(isActive = v) } }, enabled = canManage)
                                }
                            }
                        }
                    }
                    item {
                        ConstrainedColumn {
                            SectionCard(title = "Picture") {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    RemoteImage(f.imageUrl, "Collection picture", size = 72.dp)
                                    Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                        if (canManage) Row {
                                            TextButton(onClick = { photo.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = !uploading) { Text(if (uploading) "Adding…" else if (f.imageUrl == null) "Add a photo" else "Change") }
                                            if (f.imageUrl != null) TextButton(onClick = { vm.edit { it.copy(imageUrl = null) } }) { Text("Remove") }
                                        } else MutedText(if (f.imageUrl == null) "No picture" else "")
                                    }
                                }
                            }
                        }
                    }
                    item {
                        ConstrainedColumn {
                            SectionCard(title = "Products (${f.products.size})", action = { if (canManage && canPick) TextButton(onClick = { picking = true }) { Text("Add") } }) {
                                if (f.products.isEmpty()) MutedText(if (canPick) "No products yet. Tap Add." else "No products yet.")
                                if (canManage && !canPick) MutedText("Adding products needs permission to see products.")
                                f.products.forEachIndexed { i, p ->
                                    if (i > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                                    Row(Modifier.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                        RemoteImage(p.images.firstOrNull()?.url, null, size = 40.dp)
                                        Column(Modifier.weight(1f).padding(start = 10.dp)) {
                                            Text(p.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                                            MutedText(Money.format(p.basePrice, currency) + if (p.status != "ACTIVE") " · ${p.status.lowercase()}, not on the store" else "")
                                        }
                                        if (canManage) {
                                            IconButton(onClick = { vm.move(p, -1) }, enabled = i > 0, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.KeyboardArrowUp, "Move up") }
                                            IconButton(onClick = { vm.move(p, 1) }, enabled = i < f.products.lastIndex, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.KeyboardArrowDown, "Move down") }
                                            IconButton(onClick = { vm.remove(p) }, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.Close, "Take out of the collection") }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        ConstrainedColumn {
                            SectionCard(title = "In Google") {
                                OutlinedTextField(f.seoTitle, { v -> vm.edit { it.copy(seoTitle = v.take(120)) } }, label = { Text("Title (optional)") }, singleLine = true, enabled = canManage, modifier = Modifier.fillMaxWidth())
                                OutlinedTextField(f.seoDescription, { v -> vm.edit { it.copy(seoDescription = v.take(320)) } }, label = { Text("Description (optional)") }, minLines = 2, enabled = canManage, modifier = Modifier.fillMaxWidth().padding(top = 8.dp))
                            }
                        }
                    }
                    if (canManage) item { ConstrainedColumn { TextButton(onClick = { deleting = true }, enabled = !busy) { Text("Delete this collection", color = MaterialTheme.colorScheme.error) } } }
                }
            }
        }
        if (canManage && dirty) Surface(tonalElevation = 3.dp) {
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Not saved yet", Modifier.weight(1f))
                TextButton(onClick = vm::load, enabled = !busy) { Text("Undo") }
                Button(onClick = vm::save, enabled = !busy && form?.name?.isNotBlank() == true) { Text("Save") }
            }
        }
    }
    if (picking) ProductPicker("Add to ${form?.name ?: "collection"}", multi = true, exclude = form?.products?.map { it.id }?.toSet().orEmpty(), onDismiss = { picking = false }, onPick = { vm.addProducts(it); picking = false })
    if (deleting) ConfirmDialog(title = "Delete ${form?.name}?", body = "The collection goes; its products stay in the catalogue. Menu links to it stop working.", confirmLabel = "Delete", destructive = true, onConfirm = vm::delete, onDismiss = { deleting = false })
    if (leaving) AlertDialog(
        onDismissRequest = { leaving = false }, title = { Text("Leave without saving?") }, text = { Text("Your changes to this collection are lost.") },
        confirmButton = { Button(onClick = { leaving = false; vm.save(); onBack() }) { Text("Save and leave") } },
        dismissButton = { TextButton(onClick = { leaving = false; onBack() }) { Text("Leave") } },
    )
}

// ---------- Bundles ----------

@Composable
fun BundlesScreen(user: AppUser, onBack: () -> Unit, vm: BundlesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("products.manage")
    val currency = LocalStore.current.currency
    var editing by remember { mutableStateOf<BundleView?>(null) }
    var removing by remember { mutableStateOf<BundleView?>(null) }
    AdminScreen("Bundles", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { editing = BundleView(id = "", price = 0) }, modifier = Modifier.testTag("add-bundle")) { Icon(Icons.Rounded.Add, "New bundle") } }) {
        LoadedList(state, vm::load) { o ->
            item {
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text("Bundles on", style = MaterialTheme.typography.titleMedium); MutedText("Products sold together for less, shown on their product pages.") }
                            Switch(o.enabled, vm::setEnabled, enabled = canManage && !busy)
                        }
                    }
                }
            }
            if (o.bundles.isEmpty()) item { EmptyView("No bundles yet", "For example a mug and a coffee pack together for less.") }
            items(o.bundles, key = { it.id }) { b ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(b.name, style = MaterialTheme.typography.titleMedium); if (b.description.isNotBlank()) MutedText(b.description) }
                            if (b.shown) Pill("On the store", Tone.Success) else Pill("Not shown", Tone.Warning)
                        }
                        if (!b.shown && b.hiddenReason != null) MutedText(b.hiddenReason, Modifier.padding(top = 2.dp))
                        b.items.forEach { i -> Text("${i.quantity} × ${i.name}" + (i.price?.let { " · ${Money.format(it, currency)}" } ?: "") + if (!i.forSale) " (not for sale)" else "", style = MaterialTheme.typography.bodyMedium, color = if (i.forSale) MaterialTheme.colorScheme.onSurface else MaterialTheme.colorScheme.error) }
                        LabeledValue("Bundle price", Money.format(b.price, currency), emphasize = true)
                        LabeledValue("Bought separately", Money.format(b.fullPrice, currency))
                        if (b.saving > 0) LabeledValue("Customers save", Money.format(b.saving, currency))
                        if (canManage) Row {
                            TextButton(onClick = { editing = b }, enabled = !busy) { Text("Edit") }
                            TextButton(onClick = { vm.setActive(b, !b.active) }, enabled = !busy) { Text(if (b.active) "Turn off" else "Turn on") }
                            TextButton(onClick = { removing = b }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    editing?.let { b -> BundleEditor(b, currency, onDismiss = { editing = null }) { vm.put(it); editing = null } }
    removing?.let { b -> ConfirmDialog(title = "Remove ${b.name}?", body = "It stops showing on product pages. Carts that already hold it pay the normal prices.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.remove(b) }, onDismiss = { removing = null }) }
}

/** Name, price, and up to 6 products (with their option and quantity). Prices shown are today's. */
@Composable
private fun BundleEditor(start: BundleView, currency: String, onDismiss: () -> Unit, onSave: (BundleRecord) -> Unit) {
    var name by rememberSaveable { mutableStateOf(start.name) }
    var description by rememberSaveable { mutableStateOf(start.description) }
    var price by rememberSaveable { mutableStateOf(if (start.price > 0) Money.toInput(start.price, currency) else "") }
    val items = remember { mutableStateListOf(*start.items.toTypedArray()) }
    var picking by remember { mutableStateOf(false) }
    var choosingOption by remember { mutableStateOf<ProductRow?>(null) }
    val cents = Money.parse(price, currency)
    val full = items.sumOf { (it.price ?: 0L) * it.quantity }
    fun add(p: ProductRow, v: VariantRow?) {
        if (items.none { it.productId == p.id && it.variantId == v?.id }) items.add(BundleItemView(p.id, v?.id, 1, if (v != null) "${p.name} — ${v.name}" else p.name, v?.price ?: p.basePrice, p.images.firstOrNull()?.url, p.status == "ACTIVE"))
    }
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(if (start.id.isBlank()) "New bundle" else "Edit ${start.name}") },
        text = { Column(Modifier.verticalScroll(rememberScrollState()).heightIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(description, { description = it.take(300) }, label = { Text("Short description (optional)") }, modifier = Modifier.fillMaxWidth())
            Text("Products (${items.size} of 6)", style = MaterialTheme.typography.labelLarge)
            items.forEachIndexed { i, it ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(it.name, maxLines = 2, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium); MutedText(it.price?.let { p -> Money.format(p, currency) + " each" } ?: "no longer for sale") }
                    IconButton(onClick = { if (it.quantity > 1) items[i] = it.copy(quantity = it.quantity - 1) }, modifier = Modifier.size(32.dp)) { Text("−", fontWeight = FontWeight.Bold) }
                    Text(it.quantity.toString())
                    IconButton(onClick = { if (it.quantity < 20) items[i] = it.copy(quantity = it.quantity + 1) }, modifier = Modifier.size(32.dp)) { Text("+", fontWeight = FontWeight.Bold) }
                    IconButton(onClick = { items.removeAt(i) }, modifier = Modifier.size(32.dp)) { Icon(Icons.Rounded.Close, "Take out") }
                }
            }
            if (items.size < 6) OutlinedButton(onClick = { picking = true }) { Text("Add a product") }
            OutlinedTextField(price, { price = it.take(10) }, label = { Text("Bundle price") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth())
            MutedText("Bought separately today: ${Money.format(full, currency)}" + (cents?.let { c -> if (c < full) " · customers save ${Money.format(full - c, currency)}" else " · the bundle must cost less, or the store won't show it" } ?: ""))
        } },
        confirmButton = { Button(onClick = {
            onSave(BundleRecord(start.id.ifBlank { "b" + System.currentTimeMillis().toString(36) }, name.trim(), description.trim(), start.active, cents!!, items.map { it.toItem() }))
        }, enabled = name.isNotBlank() && items.size >= 2 && cents != null && cents > 0) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
    if (picking) ProductPicker("Add to the bundle", multi = false, onDismiss = { picking = false }, onPick = { rows -> picking = false; rows.firstOrNull()?.let { p -> if (p.variants.isEmpty()) add(p, null) else choosingOption = p } })
    choosingOption?.let { p ->
        AlertDialog(
            onDismissRequest = { choosingOption = null }, title = { Text("Which option of ${p.name}?") },
            text = { LazyColumn { items(p.variants, key = { it.id }) { v -> TextButton(onClick = { add(p, v); choosingOption = null }, modifier = Modifier.fillMaxWidth()) { Text("${v.name} · ${Money.format(v.price ?: p.basePrice, currency)}", Modifier.fillMaxWidth()) } } } },
            confirmButton = {}, dismissButton = { TextButton(onClick = { choosingOption = null }) { Text("Cancel") } },
        )
    }
}


@Composable
fun CatalogHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    AdminScreen("Collections & bundles", onBack) {
        LoadedList(LoadState.Ready(Unit), {}) {
            item {
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                        if (user.can("collections.view")) com.yallahaul.admin.ui.components.ListRow("Collections", subtitle = "Groups of products on the store, their order and picture", leading = { com.yallahaul.admin.ui.components.IconBadge(androidx.compose.material.icons.Icons.Outlined.CollectionsBookmark, Tone.Brand) }, trailing = { Icon(androidx.compose.material.icons.Icons.Rounded.ChevronRight, null) }, onClick = { open(com.yallahaul.admin.ui.navigation.Routes.COLLECTIONS) })
                        if (user.can("collections.view") && user.can("products.view")) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        if (user.can("products.view")) com.yallahaul.admin.ui.components.ListRow("Bundles", subtitle = "Products sold together for less", leading = { com.yallahaul.admin.ui.components.IconBadge(androidx.compose.material.icons.Icons.Outlined.Inventory2, Tone.Brand) }, trailing = { Icon(androidx.compose.material.icons.Icons.Rounded.ChevronRight, null) }, onClick = { open(com.yallahaul.admin.ui.navigation.Routes.BUNDLES) })
                    }
                }
            }
        }
    }
}

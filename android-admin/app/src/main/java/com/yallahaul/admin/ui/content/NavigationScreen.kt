package com.yallahaul.admin.ui.content

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.MenuItem
import com.yallahaul.admin.core.model.NavigationState
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RemoteImage
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.SegmentedChoice
import com.yallahaul.admin.ui.components.Tone

// Online store > Navigation on the phone: the links at the top of the store, their dropdowns, Save and Publish.

/** Where a menu item goes, in words (as the website's editor says it). */
private fun describe(item: MenuItem, nav: NavigationState, childCount: Int): String {
    val url = item.url?.trim().orEmpty()
    if (item.type == "collection") {
        val c = nav.collections.firstOrNull { it.id == item.resourceId } ?: nav.collections.firstOrNull { url == "/collections/${it.slug}" }
        if (c != null) return "Collection: ${c.name}"
        if (url.isEmpty() || url == "#") return "Collection: not chosen yet"
    }
    if (url.isEmpty() || url == "#") return if (childCount > 0) "Opens a dropdown" else "Goes nowhere yet"
    return nav.links.firstOrNull { it.path == url }?.let { "Page: ${it.label}" } ?: url
}

@Composable
fun NavigationScreen(user: AppUser, onBack: () -> Unit, vm: NavigationViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val items by vm.items.collectAsStateWithLifecycle()
    val dirty by vm.dirty.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("content.manage")
    var editing by remember { mutableStateOf<MenuItem?>(null) }
    var deleting by remember { mutableStateOf<MenuItem?>(null) }
    var publishing by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    BackHandler(enabled = dirty && canManage) { leaving = true }
    val nav = (state as? LoadState.Ready)?.data
    AdminScreen("Store menu", { if (dirty && canManage) leaving = true else onBack() }, onRefresh = if (dirty) null else vm::load, busy = busy, actions = {
        if (canManage) IconButton(onClick = { editing = MenuItem(vm.newId(), "", type = "custom", url = "#") }, modifier = Modifier.testTag("add-menu-item")) { Icon(Icons.Rounded.Add, "Add a top-level item") }
    }) {
        Column(Modifier.weight(1f)) {
            LoadedList(state, vm::load) { n ->
                item { ConstrainedColumn { MutedText("The links at the top of your store. Arrows change the order; items under a top-level item make its dropdown. Changes show on the store after Save and Publish.") } }
                val problems = n.problems.filter { p -> items.any { it.id == p.id } }
                if (problems.isNotEmpty() && !dirty) item {
                    ConstrainedColumn { SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.Rounded.Warning, null, tint = MaterialTheme.colorScheme.error); Text(" ${problems.size} thing${if (problems.size == 1) "" else "s"} to fix", style = MaterialTheme.typography.titleSmall) }
                        problems.forEach { p -> MutedText("${items.firstOrNull { it.id == p.id }?.label?.ifBlank { "Untitled" } ?: ""}: ${p.text}") }
                    } }
                }
                val roots = items.filter { it.parentId == null }
                if (roots.isEmpty()) item { EmptyView("The menu is empty", if (canManage) "Add the first item with the + button." else null) }
                items(roots, key = { it.id }) { root ->
                    ConstrainedColumn {
                        SectionCard {
                            MenuRow(root, 0, items, n, vm, canManage, busy, onEdit = { editing = it }, onDelete = { deleting = it }, onAdd = { parent, picture ->
                                editing = MenuItem(vm.newId(), "", type = if (parent.parentId == null && !picture) "collection" else "custom", url = "", parentId = parent.id, imageUrl = if (picture) "" else null)
                            })
                        }
                    }
                }
            }
        }
        if (canManage && nav != null && (dirty || nav.draft)) Surface(tonalElevation = 3.dp) {
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 16.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                if (dirty) {
                    Text("Not saved yet", Modifier.weight(1f))
                    TextButton(onClick = vm::discard, enabled = !busy) { Text("Undo") }
                    Button(onClick = vm::save, enabled = !busy) { Text("Save") }
                } else {
                    Text("Saved, not on the store yet", Modifier.weight(1f))
                    Button(onClick = { publishing = true }, enabled = !busy) { Text("Publish") }
                }
            }
        }
    }
    editing?.let { e -> if (nav != null) MenuItemDialog(e, isNew = items.none { it.id == e.id }, nav, vm, items, onDismiss = { editing = null }) { vm.put(it); editing = null } }
    deleting?.let { d ->
        val under = vm.descendants(d)
        ConfirmDialog(title = "Delete “${d.label.ifBlank { "this item" }}”?", body = (if (under > 0) "The $under link${if (under == 1) "" else "s"} under it go too. " else "") + "Nothing changes on the store until you Save and Publish.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.remove(d) }, onDismiss = { deleting = null })
    }
    if (publishing) ConfirmDialog(
        title = "Publish the menu?",
        body = "The store shows the new menu straight away." + if (nav?.otherChanges == true) " Unpublished design changes from the theme editor on the website go live at the same time." else "",
        confirmLabel = "Publish", onConfirm = vm::publish, onDismiss = { publishing = false },
    )
    if (leaving) AlertDialog(
        onDismissRequest = { leaving = false }, title = { Text("Leave without saving?") }, text = { Text("Your changes to the menu are lost.") },
        confirmButton = { Button(onClick = { leaving = false; vm.save(); onBack() }) { Text("Save and leave") } },
        dismissButton = { TextButton(onClick = { leaving = false; onBack() }) { Text("Leave") } },
    )
}

@Composable
private fun MenuRow(
    item: MenuItem, level: Int, all: List<MenuItem>, nav: NavigationState, vm: NavigationViewModel, canManage: Boolean, busy: Boolean,
    onEdit: (MenuItem) -> Unit, onDelete: (MenuItem) -> Unit, onAdd: (MenuItem, Boolean) -> Unit,
) {
    val kids = all.filter { it.parentId == item.id }
    val siblings = vm.siblings(item)
    val index = siblings.indexOfFirst { it.id == item.id }
    val problem = nav.problems.firstOrNull { it.id == item.id }
    Column(Modifier.padding(start = (level * 16).dp)) {
        if (level > 0) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant, modifier = Modifier.padding(vertical = 4.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (item.imageUrl != null) RemoteImage(item.imageUrl.ifBlank { null }, null, size = 40.dp, modifier = Modifier.padding(end = 8.dp))
            Column(Modifier.weight(1f)) {
                Text(item.label.ifBlank { "Untitled" }, style = if (level == 0) MaterialTheme.typography.titleMedium else MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                MutedText(listOfNotNull(item.group?.takeIf { it.isNotBlank() && level == 1 }?.let { "Under “$it”" }, if (item.imageUrl != null) "Picture" else null, describe(item, nav, kids.size)).joinToString(" · "))
                problem?.let { Text(it.text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error) }
            }
            if (canManage) {
                IconButton(onClick = { vm.move(item, -1) }, enabled = index > 0, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.KeyboardArrowUp, "Move up") }
                IconButton(onClick = { vm.move(item, 1) }, enabled = index in 0 until siblings.lastIndex, modifier = Modifier.size(36.dp)) { Icon(Icons.Rounded.KeyboardArrowDown, "Move down") }
            }
        }
        if (canManage) Row {
            TextButton(onClick = { onEdit(item) }, enabled = !busy) { Text("Edit") }
            if (level < nav.maxDepth - 1) TextButton(onClick = { onAdd(item, false) }, enabled = !busy) { Text(if (level == 0) "Add a link" else "Add under") }
            if (level == 0 && nav.grouped) TextButton(onClick = { onAdd(item, true) }, enabled = !busy) { Text("Add a picture") }
            TextButton(onClick = { onDelete(item) }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
        }
        kids.forEach { MenuRow(it, level + 1, all, nav, vm, canManage, busy, onEdit, onDelete, onAdd) }
    }
}

@Composable
private fun MenuItemDialog(start: MenuItem, isNew: Boolean, nav: NavigationState, vm: NavigationViewModel, items: List<MenuItem>, onDismiss: () -> Unit, onDone: (MenuItem) -> Unit) {
    var item by remember { mutableStateOf(start) }
    val uploading by vm.uploading.collectAsStateWithLifecycle()
    val url = item.url?.trim().orEmpty()
    val initialKind = when {
        item.type == "collection" -> "collection"
        url.isEmpty() && item.imageUrl == null && !isNew -> "none"
        url == "#" -> "none"
        nav.links.any { it.path == url } -> "page"
        else -> if (isNew && start.parentId == null) "none" else "web"
    }
    var kind by rememberSaveable { mutableStateOf(initialKind) }
    var choosing by remember { mutableStateOf(false) }
    val photo = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri -> uri?.let { vm.uploadPicture(item, it) { next -> item = next } } }
    val isChildOfRoot = item.parentId != null && items.firstOrNull { it.id == item.parentId }?.parentId == null
    val headings = items.filter { it.parentId == item.parentId && it.id != item.id }.mapNotNull { it.group?.trim()?.takeIf(String::isNotEmpty) }.distinct()
    val webOk = kind != "web" || Regex("^(/|https?://|mailto:|tel:)").containsMatchIn(url)
    val pictureOk = item.imageUrl == null || item.imageUrl!!.isNotBlank()
    AlertDialog(
        onDismissRequest = onDismiss, title = { Text(if (isNew) (if (item.imageUrl != null) "Add a picture" else "Add a menu item") else "Edit ${start.label.ifBlank { "item" }}") },
        text = { Column(Modifier.verticalScroll(rememberScrollState()).heightIn(max = 540.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(item.label, { item = item.copy(label = it.take(80)) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(item.labelAr.orEmpty(), { item = item.copy(labelAr = it.take(80).ifBlank { null }) }, label = { Text("Name in Arabic (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            Text("Goes to", style = MaterialTheme.typography.labelLarge)
            Row(Modifier.horizontalScroll(rememberScrollState())) {
                SegmentedChoice(listOfNotNull("collection" to "Collection", "page" to "Page", "web" to "Address", if (item.parentId == null) "none" to "Nothing" else null), kind, { k ->
                    kind = k
                    item = when (k) {
                        "collection" -> item.copy(type = "collection", url = "", resourceId = null)
                        "none" -> item.copy(type = "custom", url = "#", resourceId = null)
                        "page" -> item.copy(type = "custom", url = url.takeIf { u -> nav.links.any { it.path == u } } ?: "", resourceId = null)
                        else -> item.copy(type = "custom", url = url.takeIf { it.isNotEmpty() && it != "#" } ?: "", resourceId = null)
                    }
                })
            }
            when (kind) {
                "collection" -> TextButton(onClick = { choosing = true }) { Text(nav.collections.firstOrNull { it.id == item.resourceId }?.name ?: "Choose a collection") }
                "page" -> TextButton(onClick = { choosing = true }) { Text(nav.links.firstOrNull { it.path == url }?.label ?: "Choose a page") }
                "web" -> OutlinedTextField(url, { item = item.copy(url = it.trim().take(2000)) }, label = { Text("/shop, or https://…") }, singleLine = true, isError = !webOk, modifier = Modifier.fillMaxWidth())
                else -> MutedText("A top-level item that only opens its dropdown.")
            }
            if (isChildOfRoot && nav.grouped && item.imageUrl == null) {
                OutlinedTextField(item.group.orEmpty(), { item = item.copy(group = it.take(60).ifBlank { null }) }, label = { Text("Heading in the dropdown (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                if (headings.isNotEmpty()) MutedText("Used here: " + headings.joinToString(", "))
            }
            if (item.imageUrl != null) Row(verticalAlignment = Alignment.CenterVertically) {
                RemoteImage(item.imageUrl!!.ifBlank { null }, null, size = 64.dp)
                TextButton(onClick = { photo.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = uploading == null) { Text(if (uploading != null) "Adding…" else if (item.imageUrl!!.isBlank()) "Choose the picture" else "Change the picture") }
            }
        } },
        confirmButton = { Button(onClick = { onDone(item.copy(label = item.label.trim())) }, enabled = item.label.isNotBlank() && webOk && pictureOk && !(kind == "collection" && item.resourceId == null) && !(kind == "page" && url.isEmpty())) { Text(if (isNew) "Add" else "Done") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
    if (choosing) AlertDialog(
        onDismissRequest = { choosing = false }, title = { Text(if (kind == "collection") "Which collection?" else "Which page?") },
        text = { LazyColumn {
            if (kind == "collection") items(nav.collections, key = { it.id }) { c -> TextButton(onClick = { item = item.copy(type = "collection", resourceId = c.id, url = "/collections/${c.slug}", label = item.label.ifBlank { c.name }); choosing = false }, modifier = Modifier.fillMaxWidth()) { Text(c.name, Modifier.fillMaxWidth()) } }
            else items(nav.links, key = { it.path }) { l -> TextButton(onClick = { item = item.copy(type = "custom", url = l.path, resourceId = null, label = item.label.ifBlank { l.label.removeSuffix(" (draft)") }); choosing = false }, modifier = Modifier.fillMaxWidth()) { Text(l.label, Modifier.fillMaxWidth()) } }
        } },
        confirmButton = {}, dismissButton = { TextButton(onClick = { choosing = false }) { Text("Cancel") } },
    )
}


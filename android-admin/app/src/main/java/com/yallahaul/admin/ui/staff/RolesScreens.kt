package com.yallahaul.admin.ui.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.Button
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.PermissionArea
import com.yallahaul.admin.core.model.RoleRequest
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.ErrorView
import com.yallahaul.admin.ui.components.InlineError
import com.yallahaul.admin.ui.components.LoadMoreEffect
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadingView
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.ReauthPrompt
import com.yallahaul.admin.ui.components.SearchField
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes

// Roles: the five built-in roles (fixed) and the store's own roles, built from the same permission list as the website.

@Composable
fun RolesScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: StaffViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("users.manage")
    var deleting by remember { mutableStateOf<com.yallahaul.admin.core.model.CustomRole?>(null) }
    Box(Modifier.fillMaxSize()) {
        AdminScreen("Roles", onBack, onRefresh = vm::load, busy = busy) {
            LoadedList(state, vm::load) { data ->
                item { ConstrainedColumn { Text("Your roles", style = MaterialTheme.typography.titleMedium) } }
                if (data.roles.isEmpty()) item { ConstrainedColumn { MutedText("None yet. Create one for a position like \"Delivery coordinator\" and pick exactly what it can see and change.") } }
                items(data.roles, key = { it.id }) { r ->
                    ConstrainedColumn {
                        SectionCard {
                            Text(r.name, style = MaterialTheme.typography.titleMedium)
                            if (r.description.isNotBlank()) MutedText(r.description)
                            MutedText("${plural(r.permissions.size, "permission")} · ${r.users} staff")
                            if (canManage) Row(Modifier.padding(top = 6.dp)) {
                                TextButton(onClick = { open(Routes.role(r.id)) }) { Text("Edit") }
                                TextButton(onClick = { deleting = r }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                            }
                        }
                    }
                }
                item { ConstrainedColumn { Text("Built-in roles", style = MaterialTheme.typography.titleMedium) } }
                items(data.catalog.builtInRoles, key = { it.key }) { r ->
                    ConstrainedColumn {
                        SectionCard {
                            Text(r.name, style = MaterialTheme.typography.titleMedium)
                            MutedText(r.description)
                            MutedText("${plural(r.permissions.size, "permission")} · ${data.staff.count { it.staffRoleId == null && it.role == r.key }} staff")
                            if (canManage && r.key != "SUPER_ADMIN") TextButton(onClick = { open(Routes.role("copy-${r.key}")) }) { Text("Copy as new role") }
                        }
                    }
                }
                item { Spacer(Modifier.padding(bottom = 64.dp)) }
            }
        }
        if (canManage && state is LoadState.Ready) ExtendedFloatingActionButton(onClick = { open(Routes.role("new")) }, icon = { Icon(Icons.Rounded.Add, null) }, text = { Text("Create role") }, modifier = Modifier.align(Alignment.BottomEnd).padding(20.dp).testTag("create-role"))
    }
    deleting?.let { r -> ConfirmDialog(title = "Delete \"${r.name}\"?", body = if (r.users > 0) "${r.users} staff are on this role: move them to another role first." else "Nobody is on this role.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.deleteRole(r) { vm.load() } }, onDismiss = { deleting = null }) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RoleEditorScreen(onBack: () -> Unit, vm: StaffDetailViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    val title = when { vm.id == "new" -> "New role"; vm.id.startsWith("copy-") -> "New role"; else -> "Edit role" }
    when (val s = state) {
        is LoadState.Loading -> AdminScreen(title, onBack) { LoadingView() }
        is LoadState.Failed -> AdminScreen(title, onBack) { ErrorView(s.error, vm::load) }
        is LoadState.Ready -> {
            val data = s.data
            val existing = data.roles.firstOrNull { it.id == vm.id }
            val copied = data.catalog.builtInRoles.firstOrNull { "copy-${it.key}" == vm.id }
            var name by rememberSaveable { mutableStateOf(existing?.name ?: copied?.let { "${it.name} (custom)" } ?: "") }
            var description by rememberSaveable { mutableStateOf(existing?.description ?: copied?.description ?: "") }
            var permissions by rememberSaveable { mutableStateOf(existing?.permissions ?: copied?.permissions?.filter { it != "users.manage" } ?: listOf("dashboard.view")) }
            val total = data.catalog.sections.sumOf { sec -> sec.areas.sumOf { it.all.size } }
            fun toggle(area: PermissionArea, permission: String, on: Boolean) {
                val next = permissions.toMutableSet()
                if (on) {
                    next += permission
                    // Changing something, or an extra like refunds, includes seeing it.
                    if (permission != area.view) area.view?.let { next += it }
                } else {
                    next -= permission
                    // Not seeing it means not changing it either.
                    if (permission == area.view) next.removeAll(area.all.toSet())
                }
                permissions = next.toList()
            }
            AdminScreen(title, onBack) {
                LoadedList(LoadState.Ready(Unit), vm::load) {
                    item {
                        ConstrainedColumn {
                            SectionCard {
                                OutlinedTextField(name, { name = it.take(60) }, label = { Text("Role name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                                Spacer(Modifier.padding(top = 8.dp))
                                OutlinedTextField(description, { description = it.take(200) }, label = { Text("What this person does (optional)") }, modifier = Modifier.fillMaxWidth())
                                MutedText("${permissions.size} of $total selected. Changing something includes seeing it.")
                                if (existing != null && existing.users > 0) MutedText("${existing.users} staff are on this role. Removing access signs them out so they sign in with the new access.")
                            }
                        }
                    }
                    data.catalog.sections.forEach { section ->
                        item {
                            ConstrainedColumn {
                                SectionCard(title = section.title, action = {
                                    val all = section.areas.flatMap { it.all }
                                    val allOn = all.all { it in permissions }
                                    TextButton(onClick = { permissions = if (allOn) permissions - all.toSet() else (permissions + all).distinct() }) { Text(if (allOn) "Clear all" else "Allow all") }
                                }) {
                                    section.areas.forEach { area ->
                                        Column(Modifier.padding(vertical = 6.dp)) {
                                            Text(area.label, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                                            area.hint?.let { MutedText(it) }
                                            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                area.view?.let { p -> FilterChip(selected = p in permissions, onClick = { toggle(area, p, p !in permissions) }, label = { Text("See") }) }
                                                area.manage?.let { p -> FilterChip(selected = p in permissions, onClick = { toggle(area, p, p !in permissions) }, label = { Text(if (area.view == null) "Allowed" else "Change") }) }
                                                area.extra.forEach { x -> FilterChip(selected = x.permission in permissions, onClick = { toggle(area, x.permission, x.permission !in permissions) }, label = { Text(x.label) }) }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    item {
                        ConstrainedColumn {
                            Button(
                                onClick = { vm.saveRole(RoleRequest(id = existing?.id, name = name.trim(), description = description.trim(), permissions = permissions), onBack) },
                                enabled = !busy && name.isNotBlank() && permissions.isNotEmpty(),
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text(if (existing == null) "Create role" else "Save role") }
                        }
                    }
                }
            }
        }
    }
}

// ---------- Activity log ----------

@Composable
fun ActivityScreen(onBack: () -> Unit, vm: ActivityViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val page by vm.page.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    AdminScreen("Activity log", onBack, onRefresh = vm::reload) {
        Column(Modifier.padding(horizontal = 16.dp)) { SearchField(query, vm::search, "Search what happened", onSearch = vm::submit) }
        when (val s = state) {
            is LoadState.Loading -> LoadingView()
            is LoadState.Failed -> ErrorView(s.error, vm::reload)
            is LoadState.Ready -> {
                val list = androidx.compose.foundation.lazy.rememberLazyListState()
                LoadMoreEffect(list, page.canLoadMore, vm::loadMore)
                androidx.compose.foundation.lazy.LazyColumn(state = list, modifier = Modifier.fillMaxSize(), contentPadding = androidx.compose.foundation.layout.PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    item { MutedText("${page.total} entries") }
                    if (page.rows.isEmpty()) item { EmptyView("Nothing found", "Try other words.") }
                    items(page.rows, key = { it.id }) { row ->
                        ConstrainedColumn {
                            SectionCard {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(activityTitle(row.action), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                                    Pill(row.entity.ifBlank { "Store" }, Tone.Neutral)
                                }
                                MutedText((row.actor?.let { it.name?.ifBlank { null } ?: it.email } ?: "The store") + " · " + Dates.dateTime(row.createdAt))
                                activityDetail(row.metadataJson)?.let { MutedText(it) }
                            }
                        }
                    }
                    if (page.loadingMore) item { LoadingView() }
                    page.moreError?.let { item { InlineError(it, vm::loadMore) } }
                }
            }
        }
    }
}

/** "order.status_changed" -> "Order: status changed". */
fun activityTitle(action: String): String {
    val parts = action.split('.', limit = 2)
    val subject = parts[0].replace(Regex("([a-z])([A-Z])"), "$1 $2").replace('_', ' ').replaceFirstChar { it.uppercase() }
    val verb = parts.getOrNull(1)?.replace('_', ' ')?.replace('.', ' ')
    return if (verb.isNullOrBlank()) subject else "$subject: $verb"
}

/** A short line from the entry's details: its simple fields, never more than ~140 characters. */
fun activityDetail(metadataJson: String?): String? {
    if (metadataJson.isNullOrBlank() || metadataJson == "{}" || metadataJson == "null") return null
    val obj = runCatching { kotlinx.serialization.json.Json.parseToJsonElement(metadataJson) as? kotlinx.serialization.json.JsonObject }.getOrNull() ?: return null
    val text = obj.entries.mapNotNull { (k, v) -> (v as? kotlinx.serialization.json.JsonPrimitive)?.takeIf { !it.content.equals("null") }?.let { "$k: ${it.content}" } }.joinToString(" · ")
    return text.takeIf { it.isNotBlank() }?.let { if (it.length > 140) it.take(139) + "…" else it }
}

fun plural(n: Int, word: String) = "$n $word" + if (n == 1) "" else "s"

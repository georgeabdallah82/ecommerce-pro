package com.yallahaul.admin.ui.staff

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AdminPanelSettings
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.PersonAdd
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.NewStaffRequest
import com.yallahaul.admin.core.model.StaffMember
import com.yallahaul.admin.core.model.StaffPatch
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.Avatar
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.ErrorView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadingView
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.ReauthPrompt
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes

// Staff & access: the web admin's Users & roles, on the phone. The server decides who may do what (users.manage, only
// the owner manages the owner, nobody disables, demotes or removes themselves); the app shows only what applies.

@Composable
fun StaffListScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit, vm: StaffViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    var adding by remember { mutableStateOf(false) }
    val canManage = user.can("users.manage")
    Box(Modifier.fillMaxSize()) {
        AdminScreen("Staff & access", onBack, onRefresh = vm::load, busy = busy) {
            LoadedList(state, vm::load) { data ->
                item {
                    ConstrainedColumn {
                        SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                            ListRow("Roles and permissions", subtitle = "${data.catalog.builtInRoles.size} built-in, ${data.roles.size} custom", leading = { IconBadge(Icons.Outlined.AdminPanelSettings, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(Routes.ROLES) })
                            if (user.can("activity.view")) {
                                HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                                ListRow("Activity log", subtitle = "Who did what, and when", leading = { IconBadge(Icons.Outlined.History, Tone.Neutral) }, trailing = { Icon(Icons.Rounded.ChevronRight, null) }, onClick = { open(Routes.ACTIVITY) })
                            }
                        }
                    }
                }
                item { ConstrainedColumn { Text("${data.staff.size} staff", style = MaterialTheme.typography.titleMedium) } }
                items(data.staff, key = { it.id }) { m ->
                    ConstrainedColumn {
                        SectionCard(contentPadding = PaddingValues(0.dp)) {
                            ListRow(
                                (m.name?.takeIf { it.isNotBlank() } ?: m.email) + if (m.id == user.id) " (you)" else "",
                                subtitle = "${data.roleName(m)} · ${m.lastLoginAt?.let { "signed in ${Dates.relative(it)}" } ?: "never signed in"}",
                                leading = { Avatar(m.name?.ifBlank { m.email } ?: m.email) },
                                trailing = { StatusPills(m) },
                                onClick = { open(Routes.staff(m.id)) },
                            )
                        }
                    }
                }
                item { Spacer(Modifier.padding(bottom = 64.dp)) }
            }
        }
        if (canManage && state is LoadState.Ready) ExtendedFloatingActionButton(
            onClick = { adding = true }, icon = { Icon(Icons.Rounded.PersonAdd, null) }, text = { Text("Add staff") },
            modifier = Modifier.align(Alignment.BottomEnd).padding(20.dp),
        )
    }
    val data = (state as? LoadState.Ready)?.data
    if (adding && data != null) AddStaffDialog(data.roleChoices(user.role == "SUPER_ADMIN"), busy, onDismiss = { adding = false }) { vm.add(it) { adding = false } }
}

@Composable
private fun StatusPills(m: StaffMember) {
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (!m.isActive) Pill("Disabled", Tone.Danger)
        else if (m.totpEnabledAt == null) Pill("No 2-step", Tone.Warning)
    }
}

@Composable
private fun AddStaffDialog(roles: List<Pair<String, String>>, busy: Boolean, onDismiss: () -> Unit, onSave: (NewStaffRequest) -> Unit) {
    var name by rememberSaveable { mutableStateOf("") }
    var email by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    var role by rememberSaveable { mutableStateOf(roles.firstOrNull { it.first == "SUPPORT" }?.first ?: roles.first().first) }
    val emailOk = Regex("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$").matches(email.trim())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add staff") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                OutlinedTextField(email, { email = it.take(254) }, label = { Text("Email (they sign in with it)") }, singleLine = true, isError = email.isNotBlank() && !emailOk, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(phone, { phone = it.take(40) }, label = { Text("Phone (optional)") }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(password, { password = it.take(128) }, label = { Text("First password (8+ characters)") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), isError = password.isNotEmpty() && password.length < 8, modifier = Modifier.fillMaxWidth())
                RolePicker(roles, role) { role = it }
                MutedText("They set up 2-step login on the website the first time they sign in.")
            }
        },
        confirmButton = { Button(onClick = { onSave(NewStaffRequest(name.trim(), email.trim().lowercase(), phone.trim().ifBlank { null }, password, role)) }, enabled = !busy && emailOk && password.length >= 8) { Text("Add") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
fun RolePicker(roles: List<Pair<String, String>>, selected: String, enabled: Boolean = true, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { open = true }, enabled = enabled, modifier = Modifier.fillMaxWidth()) {
            Text("Role: " + (roles.firstOrNull { it.first == selected }?.second ?: selected), Modifier.weight(1f))
            Icon(Icons.Rounded.ExpandMore, null)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            roles.forEach { (value, label) -> DropdownMenuItem(text = { Text(label) }, onClick = { open = false; onSelect(value) }) }
        }
    }
}

// ---------- One staff member ----------

@Composable
fun StaffDetailScreen(user: AppUser, onBack: () -> Unit, vm: StaffDetailViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    ReauthPrompt(vm)
    when (val s = state) {
        is LoadState.Loading -> AdminScreen("Staff member", onBack) { LoadingView() }
        is LoadState.Failed -> AdminScreen("Staff member", onBack) { ErrorView(s.error, vm::load) }
        is LoadState.Ready -> {
            val member = s.data.staff.firstOrNull { it.id == vm.id }
            if (member == null) AdminScreen("Staff member", onBack) { MutedText("This staff member no longer exists.") }
            else StaffDetail(user, member, s.data, busy, vm, onBack)
        }
    }
}

@Composable
private fun StaffDetail(user: AppUser, m: StaffMember, data: StaffData, busy: Boolean, vm: StaffDetailViewModel, onBack: () -> Unit) {
    val self = m.id == user.id
    val owner = user.role == "SUPER_ADMIN"
    // The owner's account is managed only by the owner (the server checks this too).
    val canManage = user.can("users.manage") && (owner || m.role != "SUPER_ADMIN")
    var name by rememberSaveable(m.id) { mutableStateOf(m.name ?: "") }
    var email by rememberSaveable(m.id) { mutableStateOf(m.email) }
    var phone by rememberSaveable(m.id) { mutableStateOf(m.phone ?: "") }
    var confirm by remember { mutableStateOf<Triple<String, String, () -> Unit>?>(null) }
    var newPassword by remember { mutableStateOf(false) }
    val changed = name != (m.name ?: "") || email != m.email || phone != (m.phone ?: "")
    AdminScreen(m.name?.ifBlank { null } ?: m.email, onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(LoadState.Ready(Unit), vm::load) {
            item {
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Avatar(m.name?.ifBlank { m.email } ?: m.email, size = 52.dp)
                            Spacer(Modifier.width(14.dp))
                            Column(Modifier.weight(1f)) {
                                Text(m.name?.ifBlank { null } ?: m.email, style = MaterialTheme.typography.titleMedium)
                                MutedText(data.roleName(m))
                            }
                            StatusPills(m)
                        }
                        Spacer(Modifier.padding(top = 8.dp))
                        LabeledValue("Last sign-in", m.lastLoginAt?.let { Dates.dateTime(it) } ?: "Never")
                        LabeledValue("2-step login", if (m.totpEnabledAt != null) "On" else "Not set up")
                        LabeledValue("Added", Dates.date(m.createdAt))
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Details") {
                        OutlinedTextField(name, { name = it.take(120) }, label = { Text("Name") }, singleLine = true, enabled = canManage, modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.padding(top = 8.dp))
                        OutlinedTextField(email, { email = it.take(254) }, label = { Text("Email") }, singleLine = true, enabled = canManage, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
                        Spacer(Modifier.padding(top = 8.dp))
                        OutlinedTextField(phone, { phone = it.take(40) }, label = { Text("Phone") }, singleLine = true, enabled = canManage, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), modifier = Modifier.fillMaxWidth())
                        if (canManage && changed) {
                            if (email.trim().lowercase() != m.email) MutedText("Changing the email signs them out everywhere.")
                            Button(onClick = { vm.update(StaffPatch(m.id, name = name.trim(), email = email.trim().lowercase(), phone = phone.trim()), "Saved") }, enabled = !busy, modifier = Modifier.padding(top = 10.dp)) { Text("Save details") }
                        }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Access") {
                        RolePicker(data.roleChoices(owner), m.roleChoice, enabled = canManage && !self && !busy) { choice ->
                            if (choice != m.roleChoice) confirm = Triple("Change role?", "${m.name ?: m.email} becomes ${data.roleName(choice)}. They are signed out everywhere and sign in again with the new access.") { vm.update(StaffPatch(m.id, role = choice), "Role changed") }
                        }
                        if (self) MutedText("You can't change your own role.")
                        Row(Modifier.fillMaxWidth().padding(top = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text("Can sign in", style = MaterialTheme.typography.bodyLarge)
                                MutedText(if (m.isActive) "Turn off to block their access straight away" else "Their access is blocked")
                            }
                            Switch(checked = m.isActive, enabled = canManage && !self && !busy, onCheckedChange = { on ->
                                if (on) vm.update(StaffPatch(m.id, isActive = true), "Access restored")
                                else confirm = Triple("Disable ${m.name ?: m.email}?", "They are signed out everywhere and can't sign in until you turn this back on. Nothing they did is removed.") { vm.update(StaffPatch(m.id, isActive = false), "Access blocked") }
                            })
                        }
                    }
                }
            }
            if (canManage && !self) item {
                ConstrainedColumn {
                    SectionCard(title = "Security") {
                        OutlinedButton(onClick = { newPassword = true }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Set a new password") }
                        OutlinedButton(onClick = { confirm = Triple("Sign out everywhere?", "Every device ${m.name ?: m.email} is signed in on is signed out. They can sign in again straight away.") { vm.signOutEverywhere(m) } }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Sign out everywhere") }
                        if (m.totpEnabledAt != null) OutlinedButton(onClick = { confirm = Triple("Turn off their 2-step login?", "For someone who lost their phone and backup codes. They set it up again at their next sign-in.") { vm.update(StaffPatch(m.id, twoStepOff = true), "2-step login turned off") } }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Turn off 2-step login") }
                        Button(
                            onClick = { confirm = Triple("Remove ${m.name ?: m.email}?", "Their account is deleted and they can no longer sign in. What they did stays in the records. To only block access, turn off \"Can sign in\" instead.") { vm.remove(m, onBack) } },
                            enabled = !busy, modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error, contentColor = MaterialTheme.colorScheme.onError),
                        ) { Text("Remove staff member") }
                    }
                }
            }
        }
    }
    confirm?.let { (title, body, action) -> ConfirmDialog(title = title, body = body, confirmLabel = "Yes", destructive = true, onConfirm = action, onDismiss = { confirm = null }) }
    if (newPassword) PasswordDialog(busy, onDismiss = { newPassword = false }) { vm.update(StaffPatch(m.id, password = it), "Password set. They are signed out everywhere."); newPassword = false }
}

@Composable
private fun PasswordDialog(busy: Boolean, onDismiss: () -> Unit, onSave: (String) -> Unit) {
    var password by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Set a new password") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MutedText("Tell them the new password in person. They are signed out everywhere.")
                OutlinedTextField(password, { password = it.take(128) }, label = { Text("New password (8+ characters)") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { Button(onClick = { onSave(password) }, enabled = !busy && password.length >= 8) { Text("Set password") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

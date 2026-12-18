package com.yallahaul.admin.ui.content

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.NotificationsOff
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.rounded.Add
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
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.ChatMessage
import com.yallahaul.admin.core.model.NewNotice
import com.yallahaul.admin.core.model.TeamNotice
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.Avatar
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.ErrorView
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LoadingView
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.SegmentedChoice
import com.yallahaul.admin.ui.components.Tone

// Team notices (the banner on every admin page) and Team chat, for everyone on the staff.

@Composable
fun NoticesScreen(user: AppUser, onBack: () -> Unit, vm: NoticesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canPost = user.can("notices.manage")
    var posting by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<TeamNotice?>(null) }
    AdminScreen("Team notices", onBack, onRefresh = vm::load, busy = busy, actions = { if (canPost) IconButton(onClick = { posting = true }) { Icon(Icons.Rounded.Add, "Post a notice") } }) {
        LoadedList(state, vm::load) { notices ->
            item { ConstrainedColumn { MutedText("Notices show at the top of every admin page for the whole team.") } }
            if (notices.isEmpty()) item { EmptyView("No notices right now") }
            items(notices, key = { it.id }) { n ->
                ConstrainedColumn {
                    SectionCard {
                        Text(n.text, style = MaterialTheme.typography.bodyLarge)
                        MutedText("${n.authorName} · ${n.age}")
                        if (canPost) TextButton(onClick = { removing = n }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                    }
                }
            }
        }
    }
    if (posting) {
        var text by rememberSaveable { mutableStateOf("") }
        var keep by rememberSaveable { mutableStateOf("3d") }
        var alert by rememberSaveable { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { posting = false }, title = { Text("Post a notice") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(text, { text = it.take(300) }, label = { Text("Message") }, minLines = 3, supportingText = { Text("${text.length}/300") }, modifier = Modifier.fillMaxWidth())
                Text("Keep it for", style = MaterialTheme.typography.labelLarge)
                SegmentedChoice(listOf("1d" to "1 day", "3d" to "3 days", "7d" to "7 days", "until" to "Until removed"), keep, { keep = it })
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text("Alert the team's phones"); MutedText("Use it for something urgent.") }
                    Switch(alert, { alert = it })
                }
            } },
            confirmButton = { Button(onClick = { vm.post(NewNotice(text.trim(), keep, alert)); posting = false }, enabled = text.isNotBlank()) { Text("Post") } },
            dismissButton = { TextButton(onClick = { posting = false }) { Text("Cancel") } },
        )
    }
    removing?.let { n -> ConfirmDialog(title = "Remove this notice?", body = "It disappears from everyone's admin pages.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.remove(n) }, onDismiss = { removing = null }) }
}

@Composable
fun TeamChatListScreen(onBack: () -> Unit, openChat: (String) -> Unit, vm: ChatListViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val open by vm.open.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    LaunchedEffect(open) { open?.let { vm.opened(); openChat(it) } }
    // Back from a chat: its unread count is gone.
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        var first = true
        val obs = LifecycleEventObserver { _, e -> if (e == Lifecycle.Event.ON_RESUME) { if (!first) vm.load(); first = false } }
        owner.lifecycle.addObserver(obs); onDispose { owner.lifecycle.removeObserver(obs) }
    }
    var picking by remember { mutableStateOf(false) }
    AdminScreen("Team chat", onBack, onRefresh = vm::load, busy = busy, actions = { IconButton(onClick = { picking = true }) { Icon(Icons.Rounded.Add, "Message someone") } }) {
        LoadedList(state, vm::load) { home ->
            item {
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                        home.channels.forEachIndexed { i, c ->
                            if (i > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                            ListRow(
                                c.title.ifBlank { if (c.kind == "team") "Everyone" else "Chat" },
                                subtitle = c.last?.takeIf { it.isNotBlank() } ?: "No messages yet",
                                leading = { if (c.kind == "team") com.yallahaul.admin.ui.components.IconBadge(Icons.Outlined.Groups, Tone.Brand) else Avatar(c.title) },
                                trailing = {
                                    Column(horizontalAlignment = Alignment.End) {
                                        MutedText(c.lastAt?.let { Dates.relative(it) } ?: "")
                                        if (c.unread > 0) Pill(c.unread.toString(), Tone.Brand) else if (c.muted) Icon(Icons.Outlined.NotificationsOff, "Muted", tint = MaterialTheme.colorScheme.outline)
                                    }
                                },
                                onClick = { openChat(c.id) },
                            )
                        }
                    }
                }
            }
            item { ConstrainedColumn { MutedText("New messages show while a chat is open; pull down to refresh the list.") } }
        }
    }
    if (picking) {
        val staff = (state as? LoadState.Ready)?.data?.staff.orEmpty()
        AlertDialog(
            onDismissRequest = { picking = false }, title = { Text("Message someone") },
            text = { LazyColumn { items(staff, key = { it.id }) { m -> ListRow(m.name, leading = { Avatar(m.name, size = 36.dp) }, onClick = { picking = false; vm.startDirect(m) }) } } },
            confirmButton = {}, dismissButton = { TextButton(onClick = { picking = false }) { Text("Cancel") } },
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TeamChatScreen(onBack: () -> Unit, vm: ChatViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val channel by vm.channel.collectAsStateWithLifecycle()
    val me by vm.me.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val owner = LocalLifecycleOwner.current
    DisposableEffect(owner) {
        val obs = LifecycleEventObserver { _, e -> when (e) { Lifecycle.Event.ON_RESUME -> vm.startPolling(); Lifecycle.Event.ON_PAUSE -> vm.stopPolling(); else -> {} } }
        owner.lifecycle.addObserver(obs); onDispose { owner.lifecycle.removeObserver(obs); vm.stopPolling() }
    }
    var draft by rememberSaveable { mutableStateOf("") }
    var deleting by remember { mutableStateOf<ChatMessage?>(null) }
    val list = rememberLazyListState()
    val messages = (state as? LoadState.Ready)?.data.orEmpty()
    LaunchedEffect(messages.size) { if (messages.isNotEmpty()) list.animateScrollToItem(messages.size - 1) }
    AdminScreen(channel?.title?.ifBlank { null } ?: if (channel?.kind == "team") "Everyone" else "Chat", onBack, actions = {
        channel?.let { c -> IconButton(onClick = { vm.setMuted(!c.muted) }, enabled = !busy) { Icon(if (c.muted) Icons.Outlined.NotificationsOff else Icons.Outlined.NotificationsActive, if (c.muted) "Turn alerts on" else "Turn alerts off") } }
    }) {
        Column(Modifier.fillMaxSize().imePadding()) {
            Box(Modifier.weight(1f).fillMaxWidth()) {
                when (val s = state) {
                    is LoadState.Loading -> LoadingView()
                    is LoadState.Failed -> ErrorView(s.error, onRetry = vm::load)
                    is LoadState.Ready -> if (s.data.isEmpty()) EmptyView("No messages yet", "Say hello.") else LazyColumn(state = list, contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(s.data, key = { it.id }) { m ->
                            val mine = m.authorId == me?.id
                            val canDelete = !m.deleted && (mine || me?.isOwner == true)
                            Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                                if (!mine) MutedText(m.authorName)
                                Box(
                                    Modifier.widthIn(max = 300.dp)
                                        .background(if (mine && !m.deleted) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceContainerHigh, RoundedCornerShape(16.dp))
                                        .combinedClickable(onClick = {}, onLongClick = { if (canDelete) deleting = m }, onLongClickLabel = if (canDelete) "Delete message" else null)
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                ) {
                                    Text(if (m.deleted) "Message deleted" else m.text, style = MaterialTheme.typography.bodyMedium, color = if (m.deleted) MaterialTheme.colorScheme.onSurfaceVariant else if (mine) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface)
                                }
                                MutedText(Dates.relative(m.at))
                            }
                        }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().navigationBarsPadding().padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(draft, { draft = it.take(2000) }, placeholder = { Text("Message") }, maxLines = 4, modifier = Modifier.weight(1f))
                IconButton(onClick = { val t = draft.trim(); vm.send(t) { draft = "" } }, enabled = draft.isNotBlank() && !busy) { Icon(Icons.AutoMirrored.Rounded.Send, "Send") }
            }
        }
    }
    deleting?.let { m -> ConfirmDialog(title = "Delete this message?", body = "Everyone in the chat sees \"Message deleted\" instead.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(m) }, onDismiss = { deleting = null }) }
}

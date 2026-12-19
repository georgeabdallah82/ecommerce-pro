package com.yallahaul.admin.ui.content

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Article
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.automirrored.outlined.ForwardToInbox
import androidx.compose.material.icons.outlined.PermMedia
import androidx.compose.material.icons.outlined.QuestionAnswer
import androidx.compose.material.icons.outlined.StarOutline
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AddPhotoAlternate
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Star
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.BlogPost
import com.yallahaul.admin.core.model.ContentBody
import com.yallahaul.admin.core.model.ProductQuestion
import com.yallahaul.admin.core.model.Redirect
import com.yallahaul.admin.core.model.RedirectBody
import com.yallahaul.admin.core.model.Review
import com.yallahaul.admin.core.model.StorePage
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConfirmDialog
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RemoteImage
import com.yallahaul.admin.ui.components.SearchField
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.SegmentedChoice
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes

// Content: the web admin's Reviews, Questions, Online store (Blog, Pages, Redirects) and Files on the phone.
// Navigation menus, the theme editor and policies stay on the website.

@Composable
fun ContentHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    data class E(val t: String, val s: String, val i: ImageVector, val r: String)
    val entries = buildList {
        if (user.can("reviews.view")) {
            add(E("Reviews", "Show, hide or feature what customers wrote", Icons.Outlined.StarOutline, Routes.REVIEWS))
            add(E("Questions", "Answer shoppers' questions on product pages", Icons.Outlined.QuestionAnswer, Routes.QUESTIONS))
        }
        if (user.can("content.view")) {
            add(E("Blog", "Write, publish and unpublish posts", Icons.AutoMirrored.Outlined.Article, Routes.BLOG))
            add(E("Pages", "About us, FAQ and other store pages", Icons.Outlined.Description, Routes.PAGES))
            add(E("Store menu", "The links at the top of the store and their dropdowns", Icons.Outlined.Menu, Routes.NAVIGATION))
            add(E("Redirects", "Send an old address to a new one", Icons.AutoMirrored.Outlined.ForwardToInbox, Routes.REDIRECTS))
        }
        if (user.can("media.view")) add(E("Files", "Photos in the store's library", Icons.Outlined.PermMedia, Routes.MEDIA))
    }
    AdminScreen("Content", onBack) {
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
            item { ConstrainedColumn { MutedText("The theme and policies are edited on the website.") } }
        }
    }
}

// ---------- Reviews ----------

@Composable
private fun Stars(rating: Int) = Row { repeat(5) { i -> Icon(if (i < rating) Icons.Rounded.Star else Icons.Outlined.StarOutline, null, Modifier.padding(end = 1.dp), tint = if (i < rating) MaterialTheme.colorScheme.tertiary else MaterialTheme.colorScheme.outline) } }

@Composable
fun ReviewsScreen(user: AppUser, onBack: () -> Unit, vm: ReviewsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val filter by vm.filter.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("reviews.manage")
    var removingPhoto by remember { mutableStateOf<Pair<Review, String>?>(null) }
    AdminScreen("Reviews", onBack, onRefresh = vm::load, busy = busy) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            val all = (state as? LoadState.Ready)?.data.orEmpty()
            SegmentedChoice(listOf("waiting" to "Waiting (${all.count { !it.approved }})", "shown" to "Shown", "all" to "All"), filter, vm::setFilter, Modifier.padding(bottom = 8.dp))
        }
        LoadedList(state, vm::load) { all ->
            val rows = when (filter) { "waiting" -> all.filter { !it.approved }; "shown" -> all.filter { it.approved }; else -> all }
            if (rows.isEmpty()) item { EmptyView(if (filter == "waiting") "Nothing waiting" else "No reviews", if (filter == "waiting") "New reviews show here until you show them on the store." else null) }
            items(rows, key = { it.id }) { r ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Stars(r.rating); Text(r.product?.name ?: "Product removed", style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                            if (!r.approved) Pill("Waiting", Tone.Warning) else if (r.featured) Pill("Featured", Tone.Brand) else Pill("Shown", Tone.Success)
                        }
                        r.title?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(top = 6.dp)) }
                        r.body?.takeIf { it.isNotBlank() }?.let { Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 4.dp)) }
                        if (r.photos.isNotEmpty()) Row(Modifier.padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            r.photos.forEach { p -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                RemoteImage(p, "Customer photo", size = 72.dp)
                                if (canManage) TextButton(onClick = { removingPhoto = r to p }, enabled = !busy, contentPadding = PaddingValues(0.dp)) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                            } }
                        }
                        MutedText("${r.who} · ${Dates.date(r.createdAt)}" + (r.order?.orderNumber?.takeIf { it.isNotBlank() }?.let { " · order $it" } ?: ""))
                        if (canManage) Row {
                            TextButton(onClick = { vm.approve(r, !r.approved) }, enabled = !busy) { Text(if (r.approved) "Hide" else "Show on the store") }
                            if (r.approved) TextButton(onClick = { vm.feature(r, !r.featured) }, enabled = !busy) { Text(if (r.featured) "Unfeature" else "Feature") }
                        }
                    }
                }
            }
        }
    }
    removingPhoto?.let { (r, p) -> ConfirmDialog(title = "Remove this photo?", body = "It is deleted for good; the review stays.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.removePhoto(r, p) }, onDismiss = { removingPhoto = null }) }
}

// ---------- Questions ----------

@Composable
fun QuestionsScreen(user: AppUser, onBack: () -> Unit, vm: QuestionsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("reviews.manage")
    var answering by remember { mutableStateOf<ProductQuestion?>(null) }
    var deleting by remember { mutableStateOf<ProductQuestion?>(null) }
    AdminScreen("Questions", onBack, onRefresh = vm::load, busy = busy) {
        LoadedList(state, vm::load) { data ->
            if (!data.enabled) item { ConstrainedColumn { Pill("Questions are turned off on product pages (Settings > Selling tools on the website)", Tone.Warning) } }
            if (data.questions.isEmpty()) item { EmptyView("No questions yet") }
            val (open, done) = data.questions.partition { it.answer.isNullOrBlank() }
            if (open.isNotEmpty()) item { ConstrainedColumn { Text("Not answered (${open.size})", style = MaterialTheme.typography.titleSmall) } }
            items(open + done, key = { it.id }) { q ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(q.product?.name ?: "Product removed", Modifier.weight(1f), style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            when { q.answer.isNullOrBlank() -> Pill("New", Tone.Warning); q.published -> Pill("On the page", Tone.Success); else -> Pill("Hidden", Tone.Neutral) }
                        }
                        Text(q.question, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(top = 6.dp))
                        MutedText("${q.name.ifBlank { "Shopper" }}" + (q.phone?.takeIf { it.isNotBlank() }?.let { " · $it" } ?: "") + " · ${Dates.date(q.createdAt)}")
                        q.answer?.takeIf { it.isNotBlank() }?.let { Text("Answer: $it", style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp)) }
                        if (canManage) Row {
                            TextButton(onClick = { answering = q }, enabled = !busy) { Text(if (q.answer.isNullOrBlank()) "Answer" else "Edit answer") }
                            if (!q.answer.isNullOrBlank()) TextButton(onClick = { vm.setPublished(q, !q.published) }, enabled = !busy) { Text(if (q.published) "Hide" else "Show") }
                            TextButton(onClick = { deleting = q }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    answering?.let { q ->
        var text by rememberSaveable { mutableStateOf(q.answer.orEmpty()) }
        var publish by rememberSaveable { mutableStateOf(q.answer.isNullOrBlank() || q.published) }
        AlertDialog(
            onDismissRequest = { answering = null }, title = { Text("Answer") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                MutedText(q.question)
                OutlinedTextField(text, { text = it.take(2000) }, label = { Text("Your answer") }, minLines = 3, modifier = Modifier.fillMaxWidth())
                Row(verticalAlignment = Alignment.CenterVertically) { Text("Show it on the product page", Modifier.weight(1f)); Switch(publish, { publish = it }) }
            } },
            confirmButton = { Button(onClick = { vm.answer(q, text.trim(), publish); answering = null }, enabled = text.isNotBlank()) { Text("Save") } },
            dismissButton = { TextButton(onClick = { answering = null }) { Text("Cancel") } },
        )
    }
    deleting?.let { q -> ConfirmDialog(title = "Delete this question?", body = "\"${q.question.take(80)}\" and its answer are removed for good.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(q) }, onDismiss = { deleting = null }) }
}

// ---------- Blog and pages ----------

/** One editor for a blog post or a page: the body is plain text on the phone (see RichText). */
@Composable
private fun ContentEditorDialog(
    kind: String, id: String?, title0: String, body0: String?, status0: String, excerpt0: String? = null, tags0: List<String>? = null,
    seoTitle0: String?, seoDescription0: String?, onDismiss: () -> Unit, onSave: (ContentBody) -> Unit,
) {
    val isPost = kind == "post"
    val plain = RichText.isPlain(body0)
    var title by rememberSaveable { mutableStateOf(title0) }
    var body by rememberSaveable { mutableStateOf(if (plain) RichText.toText(body0) else "") }
    var excerpt by rememberSaveable { mutableStateOf(excerpt0.orEmpty()) }
    var tags by rememberSaveable { mutableStateOf(tags0.orEmpty().joinToString(", ")) }
    var seoTitle by rememberSaveable { mutableStateOf(seoTitle0.orEmpty()) }
    var seoDescription by rememberSaveable { mutableStateOf(seoDescription0.orEmpty()) }
    var publish by rememberSaveable { mutableStateOf(status0 == "PUBLISHED") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (id == null) (if (isPost) "New blog post" else "New page") else "Edit ${if (isPost) "post" else "page"}") },
        text = { Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(title, { title = it.take(200) }, label = { Text("Title") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            if (isPost) OutlinedTextField(excerpt, { excerpt = it.take(500) }, label = { Text("Short summary (optional)") }, minLines = 2, modifier = Modifier.fillMaxWidth())
            if (plain) {
                OutlinedTextField(body, { body = it.take(50_000) }, label = { Text("Text") }, minLines = 6, modifier = Modifier.fillMaxWidth().heightIn(max = 320.dp))
                MutedText("Leave an empty line between paragraphs. Headings, links and pictures are added on the website.")
            } else MutedText("This text has formatting (headings, links or pictures), so it is edited on the website. Everything else can be changed here.")
            if (isPost) OutlinedTextField(tags, { tags = it.take(400) }, label = { Text("Tags, separated by commas") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(seoTitle, { seoTitle = it.take(200) }, label = { Text("Title in Google (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(seoDescription, { seoDescription = it.take(500) }, label = { Text("Description in Google (optional)") }, minLines = 2, modifier = Modifier.fillMaxWidth())
            if (id == null) Row(verticalAlignment = Alignment.CenterVertically) { Text("Publish now", Modifier.weight(1f)); Switch(publish, { publish = it }) }
        } },
        confirmButton = { Button(onClick = {
            onSave(ContentBody(
                id = id, title = title.trim(),
                excerpt = if (isPost) excerpt.trim() else null,
                bodyHtml = if (plain) RichText.toHtml(body) else null,
                status = if (id == null) (if (publish) "PUBLISHED" else "DRAFT") else null,
                tags = if (isPost) tags.split(',').map { it.trim() }.filter { it.isNotEmpty() } else null,
                seoTitle = seoTitle.trim(), seoDescription = seoDescription.trim(),
            ))
        }, enabled = title.isNotBlank()) { Text("Save") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}

@Composable
private fun StatusPill(status: String) = if (status == "PUBLISHED") Pill("Published", Tone.Success) else Pill("Draft", Tone.Neutral)

@Composable
fun BlogScreen(user: AppUser, onBack: () -> Unit, vm: BlogViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("content.manage")
    var editing by remember { mutableStateOf<BlogPost?>(null) }
    var creating by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<BlogPost?>(null) }
    AdminScreen("Blog", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { creating = true }) { Icon(Icons.Rounded.Add, "New post") } }) {
        LoadedList(state, vm::load) { posts ->
            if (posts.isEmpty()) item { EmptyView("No posts yet") }
            items(posts, key = { it.id }) { p ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.Top) {
                            if (!p.featuredImage.isNullOrBlank()) RemoteImage(p.featuredImage, null, size = 56.dp, modifier = Modifier.padding(end = 12.dp))
                            Column(Modifier.weight(1f)) { Text(p.title, style = MaterialTheme.typography.titleMedium); MutedText("/blog/${p.handle} · updated ${Dates.date(p.updatedAt)}") }
                            StatusPill(p.status)
                        }
                        (p.excerpt?.takeIf { it.isNotBlank() } ?: RichText.toText(p.bodyHtml).takeIf { it.isNotBlank() })?.let { Text(it, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp)) }
                        if (p.tags.isNotEmpty()) MutedText(p.tags.joinToString(" · "))
                        if (canManage) Row {
                            TextButton(onClick = { vm.setStatus(p, if (p.status == "PUBLISHED") "DRAFT" else "PUBLISHED") }, enabled = !busy) { Text(if (p.status == "PUBLISHED") "Unpublish" else "Publish") }
                            TextButton(onClick = { editing = p }, enabled = !busy) { Text("Edit") }
                            TextButton(onClick = { deleting = p }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    if (creating) ContentEditorDialog("post", null, "", null, "DRAFT", "", emptyList(), null, null, onDismiss = { creating = false }) { vm.save(it); creating = false }
    editing?.let { p -> ContentEditorDialog("post", p.id, p.title, p.bodyHtml, p.status, p.excerpt, p.tags, p.seoTitle, p.seoDescription, onDismiss = { editing = null }) { vm.save(it); editing = null } }
    deleting?.let { p -> ConfirmDialog(title = "Delete \"${p.title}\"?", body = "The post is removed from the store for good." + if (p.status == "PUBLISHED") " Anyone opening its address gets a not-found page." else "", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(p) }, onDismiss = { deleting = null }) }
}

@Composable
fun PagesScreen(user: AppUser, onBack: () -> Unit, vm: PagesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("content.manage")
    var editing by remember { mutableStateOf<StorePage?>(null) }
    var creating by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<StorePage?>(null) }
    AdminScreen("Pages", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { creating = true }) { Icon(Icons.Rounded.Add, "New page") } }) {
        LoadedList(state, vm::load) { pages ->
            if (pages.isEmpty()) item { EmptyView("No pages yet") }
            items(pages, key = { it.id }) { p ->
                ConstrainedColumn {
                    SectionCard {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) { Text(p.title, style = MaterialTheme.typography.titleMedium); MutedText("/${p.handle} · updated ${Dates.date(p.updatedAt)}") }
                            StatusPill(p.status)
                        }
                        RichText.toText(p.bodyHtml).takeIf { it.isNotBlank() }?.let { Text(it, maxLines = 3, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(top = 6.dp)) }
                        if (canManage) Row {
                            TextButton(onClick = { vm.setStatus(p, if (p.status == "PUBLISHED") "DRAFT" else "PUBLISHED") }, enabled = !busy) { Text(if (p.status == "PUBLISHED") "Unpublish" else "Publish") }
                            TextButton(onClick = { editing = p }, enabled = !busy) { Text("Edit") }
                            TextButton(onClick = { deleting = p }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    if (creating) ContentEditorDialog("page", null, "", null, "DRAFT", seoTitle0 = null, seoDescription0 = null, onDismiss = { creating = false }) { vm.save(it); creating = false }
    editing?.let { p -> ContentEditorDialog("page", p.id, p.title, p.bodyHtml, p.status, seoTitle0 = p.seoTitle, seoDescription0 = p.seoDescription, onDismiss = { editing = null }) { vm.save(it); editing = null } }
    deleting?.let { p -> ConfirmDialog(title = "Delete \"${p.title}\"?", body = "The page is removed from the store for good. Links to /${p.handle} in menus stop working.", confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(p) }, onDismiss = { deleting = null }) }
}

// ---------- Redirects ----------

@Composable
fun RedirectsScreen(user: AppUser, onBack: () -> Unit, vm: RedirectsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("content.manage")
    var editing by remember { mutableStateOf<Redirect?>(null) }
    var creating by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<Redirect?>(null) }
    AdminScreen("Redirects", onBack, onRefresh = vm::load, busy = busy, actions = { if (canManage) IconButton(onClick = { creating = true }) { Icon(Icons.Rounded.Add, "Add a redirect") } }) {
        LoadedList(state, vm::load) { rows ->
            item { ConstrainedColumn { MutedText("Someone opening the old address is sent to the new one, e.g. an old product link.") } }
            if (rows.isEmpty()) item { EmptyView("No redirects") }
            items(rows, key = { it.id }) { r ->
                ConstrainedColumn {
                    SectionCard {
                        Text(r.fromPath, style = MaterialTheme.typography.titleSmall)
                        Text("→ ${r.toPath}", style = MaterialTheme.typography.bodyMedium)
                        MutedText("Used ${r.hits} ${if (r.hits == 1) "time" else "times"} · added ${Dates.date(r.createdAt)}")
                        if (canManage) Row {
                            TextButton(onClick = { editing = r }, enabled = !busy) { Text("Edit") }
                            TextButton(onClick = { deleting = r }, enabled = !busy) { Text("Remove", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
        }
    }
    if (creating || editing != null) {
        val r = editing
        var from by rememberSaveable { mutableStateOf(r?.fromPath ?: "/") }
        var to by rememberSaveable { mutableStateOf(r?.toPath ?: "/") }
        AlertDialog(
            onDismissRequest = { creating = false; editing = null }, title = { Text(if (r == null) "Add a redirect" else "Edit redirect") },
            text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(from, { from = it.trim().take(500) }, label = { Text("Old address (e.g. /old-page)") }, singleLine = true, isError = !from.startsWith("/"), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(to, { to = it.trim().take(2000) }, label = { Text("Send to (a path like /shop, or a full link)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            } },
            confirmButton = { Button(onClick = { vm.save(RedirectBody(r?.id, from, to)); creating = false; editing = null }, enabled = from.length > 1 && from.startsWith("/") && to.isNotBlank() && from != to) { Text("Save") } },
            dismissButton = { TextButton(onClick = { creating = false; editing = null }) { Text("Cancel") } },
        )
    }
    deleting?.let { r -> ConfirmDialog(title = "Remove this redirect?", body = "${r.fromPath} stops sending visitors to ${r.toPath}.", confirmLabel = "Remove", destructive = true, onConfirm = { vm.delete(r) }, onDismiss = { deleting = null }) }
}

// ---------- Files ----------

@Composable
fun MediaScreen(user: AppUser, onBack: () -> Unit, vm: MediaViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val busy by vm.busy.collectAsStateWithLifecycle()
    val query by vm.query.collectAsStateWithLifecycle()
    val usage by vm.usage.collectAsStateWithLifecycle()
    val uploading by vm.uploading.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    val canManage = user.can("media.manage")
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { uris -> if (uris.isNotEmpty()) vm.upload(uris) }
    AdminScreen("Files", onBack, onRefresh = vm::load, busy = busy || uploading > 0, actions = {
        if (canManage) IconButton(onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) }, enabled = uploading == 0) { Icon(Icons.Rounded.AddPhotoAlternate, "Add photos") }
    }) {
        Column(Modifier.padding(horizontal = 16.dp)) {
            SearchField(query, vm::search, "Name or description", onSearch = vm::load)
            if (uploading > 0) MutedText("Adding photos… $uploading left", Modifier.padding(top = 6.dp))
        }
        LoadedList(state, vm::load) { page ->
            if (page.rows.isEmpty()) item { EmptyView("No files", if (canManage) "Add photos with the button at the top. Up to 5 MB each." else null) }
            items(page.rows, key = { it.id }) { f ->
                ConstrainedColumn {
                    SectionCard(contentPadding = PaddingValues(10.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            RemoteImage(f.url, f.alt ?: f.name, size = 64.dp)
                            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                                Text(f.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleSmall)
                                MutedText(listOfNotNull(
                                    if (f.width != null && f.height != null) "${f.width}×${f.height}" else null,
                                    f.sizeBytes?.let { if (it >= 1_048_576) "%.1f MB".format(it / 1_048_576.0) else "${(it + 1023) / 1024} KB" },
                                    Dates.date(f.createdAt),
                                ).joinToString(" · "))
                            }
                            if (canManage) TextButton(onClick = { vm.askDelete(f) }, enabled = !busy) { Text("Delete", color = MaterialTheme.colorScheme.error) }
                        }
                    }
                }
            }
            if (page.rows.size < page.total) item { ConstrainedColumn { TextButton(onClick = vm::more, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("Show more (${page.total - page.rows.size} older)") } } }
        }
    }
    usage?.let { (f, usedIn) ->
        ConfirmDialog(
            title = "Delete ${f.name}?",
            body = if (usedIn.isEmpty()) "It isn't used anywhere on the store. It is deleted for good." else "It is still used in: ${usedIn.take(6).joinToString(", ")}${if (usedIn.size > 6) " and ${usedIn.size - 6} more" else ""}. Those places will show a missing picture.",
            confirmLabel = "Delete", destructive = true, onConfirm = { vm.delete(f) }, onDismiss = vm::dismissDelete,
        )
    }
}


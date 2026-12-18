package com.yallahaul.admin.ui.content

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.data.ContentRepository
import com.yallahaul.admin.core.data.ProductsRepository
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class ReviewsViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<List<Review>>() {
    private val _filter = MutableStateFlow("waiting")
    /** "waiting" (not shown yet), "shown" or "all". */
    val filter: StateFlow<String> = _filter.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.reviews()
    fun setFilter(f: String) { _filter.value = f }
    fun approve(r: Review, on: Boolean) = act<Any>(if (on) "Review shown on the store" else "Review hidden") { repo.updateReview(ReviewPatch(r.id, approved = on)) }
    fun feature(r: Review, on: Boolean) = act<Any>(if (on) "Review featured" else "No longer featured") { repo.updateReview(ReviewPatch(r.id, featured = on)) }
    fun removePhoto(r: Review, photo: String) = act<Any>("Photo removed") { repo.updateReview(ReviewPatch(r.id, removePhoto = photo)) }
}

@HiltViewModel
class QuestionsViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<QuestionsResponse>() {
    init { load() }
    override suspend fun fetch() = repo.questions()
    fun answer(q: ProductQuestion, answer: String, publish: Boolean) =
        act<Any>(if (publish) "Answer saved and shown on the product page" else "Answer saved") { repo.updateQuestion(QuestionPatch(q.id, answer = answer, published = publish)) }
    fun setPublished(q: ProductQuestion, on: Boolean) = act<Any>(if (on) "Shown on the product page" else "Hidden") { repo.updateQuestion(QuestionPatch(q.id, published = on)) }
    fun delete(q: ProductQuestion) = act<Any>("Question deleted") { repo.deleteQuestion(q.id) }
}

@HiltViewModel
class BlogViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<List<BlogPost>>() {
    init { load() }
    override suspend fun fetch() = repo.blogPosts()
    fun save(body: ContentBody) = act<Any>(if (body.id == null) "Post created" else "Saved") { repo.saveBlogPost(body) }
    fun setStatus(p: BlogPost, status: String) = act<Any>(if (status == "PUBLISHED") "Published" else "Moved to drafts") { repo.saveBlogPost(ContentBody(id = p.id, status = status)) }
    fun delete(p: BlogPost) = act<Any>("Post deleted") { repo.deleteBlogPost(p.id) }
}

@HiltViewModel
class PagesViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<List<StorePage>>() {
    init { load() }
    override suspend fun fetch() = repo.pages()
    fun save(body: ContentBody) = act<Any>(if (body.id == null) "Page created" else "Saved") { repo.savePage(body) }
    fun setStatus(p: StorePage, status: String) = act<Any>(if (status == "PUBLISHED") "Published" else "Moved to drafts") { repo.savePage(ContentBody(id = p.id, status = status)) }
    fun delete(p: StorePage) = act<Any>("Page deleted") { repo.deletePage(p.id) }
}

@HiltViewModel
class RedirectsViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<List<Redirect>>() {
    init { load() }
    override suspend fun fetch() = repo.redirects()
    fun save(body: RedirectBody) = act<Any>(if (body.id == null) "Redirect added" else "Saved") { repo.saveRedirect(body) }
    fun delete(r: Redirect) = act<Any>("Redirect removed") { repo.deleteRedirect(r.id) }
}

@HiltViewModel
class MediaViewModel @Inject constructor(private val repo: ContentRepository, private val products: ProductsRepository) : LoaderViewModel<MediaPage>() {
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()
    private val _usage = MutableStateFlow<Pair<MediaFile, List<String>>?>(null)
    /** The file about to be deleted and where the store still uses it (empty: nowhere). */
    val usage: StateFlow<Pair<MediaFile, List<String>>?> = _usage.asStateFlow()
    private val _uploading = MutableStateFlow(0)
    val uploading: StateFlow<Int> = _uploading.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.media(_query.value, 0)
    fun search(text: String) { _query.value = text }

    /** Shows more of the library under what is already loaded. */
    fun more() {
        val now = (state.value as? com.yallahaul.admin.ui.components.LoadState.Ready)?.data ?: return
        act("", reload = false, onSuccess = { page: MediaPage -> replace(now.copy(rows = now.rows + page.rows.filter { r -> now.rows.none { it.id == r.id } }, total = page.total)) }) { repo.media(_query.value, now.rows.size) }
    }

    fun askDelete(file: MediaFile) = viewModelScope.launch {
        when (val r = repo.mediaUsage(file.id)) {
            is ApiResult.Success -> _usage.value = file to r.data
            is ApiResult.Failure -> say(r.error.message)
        }
    }
    fun dismissDelete() { _usage.value = null }
    fun delete(file: MediaFile) { _usage.value = null; act<Any>("File deleted") { repo.deleteMedia(file.id) } }

    fun upload(uris: List<Uri>) = viewModelScope.launch {
        _uploading.value = uris.size
        var failed: String? = null
        for (uri in uris) {
            when (val r = products.uploadImage(uri, "", prefix = "photo")) { is ApiResult.Failure -> failed = r.error.message; else -> {} }
            _uploading.value -= 1
        }
        say(failed ?: if (uris.size == 1) "Photo added" else "${uris.size} photos added")
        load()
    }
}

@HiltViewModel
class NoticesViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<List<TeamNotice>>() {
    init { load() }
    override suspend fun fetch() = repo.notices()
    fun post(body: NewNotice) = act<Any>(if (body.alert) "Notice posted; the team's phones are alerted" else "Notice posted") { repo.postNotice(body) }
    fun remove(n: TeamNotice) = act<Any>("Notice removed") { repo.removeNotice(n.id) }
}

@HiltViewModel
class ChatListViewModel @Inject constructor(private val repo: ContentRepository) : LoaderViewModel<ChatHome>() {
    private val _open = MutableStateFlow<String?>(null)
    /** A direct chat just started, to open. */
    val open: StateFlow<String?> = _open.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.chatHome()
    fun startDirect(member: ChatMember) = act("", reload = false, onSuccess = { r: ChatSent -> _open.value = r.channelId }) { repo.chatAction(ChatAction("dm", userId = member.id)) }
    fun opened() { _open.value = null }
}

@HiltViewModel
class ChatViewModel @Inject constructor(private val repo: ContentRepository, saved: SavedStateHandle) : LoaderViewModel<List<ChatMessage>>() {
    val channelId: String = checkNotNull(saved["id"])
    private val _channel = MutableStateFlow<ChatChannel?>(null)
    val channel: StateFlow<ChatChannel?> = _channel.asStateFlow()
    private val _me = MutableStateFlow<ChatMe?>(null)
    val me: StateFlow<ChatMe?> = _me.asStateFlow()
    private var polling: Job? = null

    init {
        load()
        viewModelScope.launch {
            (repo.chatHome() as? ApiResult.Success)?.data?.let { home -> _me.value = home.me; _channel.value = home.channels.firstOrNull { it.id == channelId } }
        }
    }
    override suspend fun fetch() = repo.chatMessages(channelId)

    /** New messages every few seconds while the chat is on screen (the website gets them live; the app asks). */
    fun startPolling() {
        if (polling?.isActive == true) return
        polling = viewModelScope.launch { while (isActive) { delay(POLL_MS); reloadQuietly() } }
    }
    fun stopPolling() { polling?.cancel(); polling = null }

    fun send(text: String, sent: () -> Unit) = act("", onSuccess = { _: ChatSent -> sent() }) { repo.chatAction(ChatAction("send", channelId = channelId, text = text)) }
    fun delete(m: ChatMessage) = act<Any>("Message deleted") { repo.chatAction(ChatAction("delete", messageId = m.id)) }
    fun setMuted(on: Boolean) = act("", reload = false, onSuccess = { _: ChatSent -> _channel.value = _channel.value?.copy(muted = on); say(if (on) "Alerts for this chat are off" else "Alerts for this chat are on") }) {
        repo.chatAction(ChatAction("mute", channelId = channelId, muted = on))
    }

    companion object { const val POLL_MS = 8_000L }
}

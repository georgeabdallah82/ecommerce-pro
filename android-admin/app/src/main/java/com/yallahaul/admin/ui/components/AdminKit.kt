package com.yallahaul.admin.ui.components

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.network.ApiResult
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.abs

// Building blocks for the admin sections (reports, staff, POS management, settings...): one look and one behaviour
// for every screen that loads something, shows it, and lets the person act on it.

/** Loads one thing, keeps it while refreshing, and reports the outcome of actions as short messages. */
abstract class LoaderViewModel<T> : ViewModel() {
    private val _state = MutableStateFlow<LoadState<T>>(LoadState.Loading)
    val state: StateFlow<LoadState<T>> = _state.asStateFlow()
    private val _busy = MutableStateFlow(false)
    val busy: StateFlow<Boolean> = _busy.asStateFlow()
    private val _messages = Channel<String>(Channel.BUFFERED)
    val messages: Flow<String> = _messages.receiveAsFlow()

    protected abstract suspend fun fetch(): ApiResult<T>

    fun load() {
        val current = _state.value
        if (current is LoadState.Ready) _state.value = current.copy(refreshing = true, refreshError = null)
        viewModelScope.launch {
            when (val result = fetch()) {
                is ApiResult.Success -> _state.value = LoadState.Ready(result.data)
                is ApiResult.Failure -> _state.value = (_state.value as? LoadState.Ready)?.copy(refreshing = false, refreshError = result.error.message) ?: LoadState.Failed(result.error)
            }
        }
    }

    /** Runs a change; on success shows [done] and reloads, on failure shows the server's message. */
    protected fun <R> act(done: String, reload: Boolean = true, onSuccess: (R) -> Unit = {}, call: suspend () -> ApiResult<R>) {
        if (_busy.value) return
        _busy.value = true
        viewModelScope.launch {
            when (val result = call()) {
                is ApiResult.Success -> { onSuccess(result.data); if (done.isNotBlank()) _messages.send(done); if (reload) load() }
                is ApiResult.Failure -> _messages.send(result.error.message)
            }
            _busy.value = false
        }
    }

    protected fun say(message: String) { viewModelScope.launch { _messages.send(message) } }
}

/** A screen with a title, a back arrow and a refresh button. */
@Composable
fun AdminScreen(title: String, onBack: () -> Unit, onRefresh: (() -> Unit)? = null, busy: Boolean = false, actions: @Composable () -> Unit = {}, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopAppBar(
            title = { Text(title) },
            navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, "Back") } },
            actions = {
                actions()
                if (onRefresh != null) IconButton(onClick = onRefresh, enabled = !busy) { Icon(Icons.Rounded.Refresh, "Refresh") }
            },
            colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
        )
        content()
    }
}

/** Shows the messages a [LoaderViewModel] sends in the app's snackbar. */
@Composable
fun CollectMessages(messages: Flow<String>) {
    val snackbar = LocalSnackbar.current
    LaunchedEffect(messages) { messages.collect { snackbar.showSnackbar(it) } }
}

/** Loading, failed, or the content in a pull-to-refresh list of cards. */
@Composable
fun <T> LoadedList(state: LoadState<T>, onRefresh: () -> Unit, content: LazyListScope.(T) -> Unit) {
    when (state) {
        is LoadState.Loading -> LoadingView()
        is LoadState.Failed -> ErrorView(state.error, onRetry = onRefresh)
        is LoadState.Ready -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = onRefresh, modifier = Modifier.fillMaxSize()) {
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp, top = 4.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (state.refreshError != null) item { InlineError(state.refreshError, onRefresh) }
                content(state.data)
            }
        }
    }
}

/** 7, 30, 90 days or a year. */
@Composable
fun RangeChoice(days: Int, onDays: (Int) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier.horizontalScroll(rememberScrollState())) {
        SegmentedChoice(listOf("7" to "7 days", "30" to "30 days", "90" to "90 days", "365" to "Year"), days.toString(), { onDays(it.toInt()) })
    }
}

/** A figure with its label, and the change against the period before when known. */
@Composable
fun MetricTile(label: String, value: String, modifier: Modifier = Modifier, change: Double? = null, caption: String? = null) {
    SectionCard(modifier) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 4.dp))
        if (change != null) Pill(percentChange(change), if (change >= 0) Tone.Success else Tone.Danger, Modifier.padding(top = 6.dp))
        if (caption != null) Text(caption, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
    }
}

/** Two tiles side by side. */
@Composable
fun TileRow(content: @Composable (Modifier) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) { content(Modifier.weight(1f)) }
}

fun percentChange(change: Double): String = (if (change >= 0) "+" else "−") + String.format(Locale.US, "%.1f%%", abs(change)) + " vs before"
fun percent(value: Double): String = String.format(Locale.US, "%.1f%%", value)

package com.yallahaul.admin.ui.content

import android.net.Uri
import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.data.ContentRepository
import com.yallahaul.admin.core.data.ProductsRepository
import com.yallahaul.admin.core.model.MenuItem
import com.yallahaul.admin.core.model.NavigationState
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * The store menu being edited. Changes stay on the phone until Save (the draft, like the web editor's Save);
 * Publish puts the draft live. Ordering follows the website's rule (lib/menu-editor.ts siblingsOf).
 */
@HiltViewModel
class NavigationViewModel @Inject constructor(private val repo: ContentRepository, private val products: ProductsRepository) : LoaderViewModel<NavigationState>() {
    private val _items = MutableStateFlow<List<MenuItem>>(emptyList())
    val items: StateFlow<List<MenuItem>> = _items.asStateFlow()
    private val _dirty = MutableStateFlow(false)
    val dirty: StateFlow<Boolean> = _dirty.asStateFlow()
    private val _uploading = MutableStateFlow<String?>(null)
    /** The item whose picture is being uploaded. */
    val uploading: StateFlow<String?> = _uploading.asStateFlow()
    init { load() }

    override suspend fun fetch(): ApiResult<NavigationState> = repo.navigation().also { r -> if (r is ApiResult.Success) { _items.value = r.data.items; _dirty.value = false } }

    private val grouped get() = (state.value as? LoadState.Ready)?.data?.grouped ?: true
    private fun set(list: List<MenuItem>) { _items.value = list; _dirty.value = true }

    fun children(parentId: String?) = _items.value.filter { it.parentId == parentId }
    fun depth(item: MenuItem): Int { var d = 0; var p = item.parentId; val seen = mutableSetOf<String>(); while (p != null && seen.add(p)) { d++; p = _items.value.firstOrNull { it.id == p }?.parentId }; return d }

    private fun heading(i: MenuItem) = i.group?.trim().orEmpty()
    private fun isPicture(i: MenuItem) = i.imageUrl != null
    private fun byHeading(parentId: String?) = parentId != null && _items.value.any { it.id == parentId && it.parentId == null }
    /** The items ↑ / ↓ moves [item] among: those shown next to it on the store. */
    fun siblings(item: MenuItem): List<MenuItem> {
        val all = children(item.parentId)
        if (!grouped) return all
        val headings = byHeading(item.parentId) && !isPicture(item)
        return all.filter { isPicture(it) == isPicture(item) && (!headings || heading(it) == heading(item)) }
    }
    fun move(item: MenuItem, by: Int) {
        val sib = siblings(item); val other = sib.getOrNull(sib.indexOfFirst { it.id == item.id } + by) ?: return
        val list = _items.value.toMutableList(); val a = list.indexOfFirst { it.id == item.id }; val b = list.indexOfFirst { it.id == other.id }
        list[a] = other; list[b] = item; set(list)
    }
    fun put(item: MenuItem) { val list = _items.value; set(if (list.any { it.id == item.id }) list.map { if (it.id == item.id) item else it } else list + item) }
    fun remove(item: MenuItem) {
        val gone = mutableSetOf(item.id); var grew = true
        while (grew) { grew = false; for (i in _items.value) if (i.parentId in gone && gone.add(i.id)) grew = true }
        set(_items.value.filter { it.id !in gone })
    }
    fun descendants(item: MenuItem): Int { val gone = mutableSetOf(item.id); var grew = true; while (grew) { grew = false; for (i in _items.value) if (i.parentId in gone && gone.add(i.id)) grew = true }; return gone.size - 1 }
    fun newId() = "nav-${System.currentTimeMillis()}-${(0..0xffffff).random().toString(36)}"

    fun uploadPicture(item: MenuItem, uri: Uri, then: (MenuItem) -> Unit) = viewModelScope.launch {
        _uploading.value = item.id
        when (val r = products.uploadImage(uri, item.label, prefix = "menu")) {
            is ApiResult.Success -> then(item.copy(imageUrl = r.data.url))
            is ApiResult.Failure -> say(r.error.message)
        }
        _uploading.value = null
    }

    fun save() = act("Saved. Publish to show it on the store.", reload = false, onSuccess = { s: NavigationState -> replace(s); _items.value = s.items; _dirty.value = false }) { repo.saveNavigation(_items.value) }
    fun publish() = act<Any>("Published: the store shows the new menu") { repo.publishTheme() }
    fun discard() = load()
}

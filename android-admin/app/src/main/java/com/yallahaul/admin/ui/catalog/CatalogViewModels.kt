package com.yallahaul.admin.ui.catalog

import android.net.Uri
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.data.CatalogRepository
import com.yallahaul.admin.core.data.ProductsRepository
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoadState
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class CollectionsViewModel @Inject constructor(private val repo: CatalogRepository) : LoaderViewModel<CollectionList>() {
    private val _status = MutableStateFlow("ALL")
    val status: StateFlow<String> = _status.asStateFlow()
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()
    private val _created = MutableStateFlow<String?>(null)
    /** A collection just made, to open. */
    val created: StateFlow<String?> = _created.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.collections(_status.value, _query.value)
    fun setStatus(s: String) { if (s != _status.value) { _status.value = s; load() } }
    fun search(text: String) { _query.value = text }
    fun create(name: String, description: String?) = act("Collection made", onSuccess = { c: CollectionItem -> _created.value = c.id }) { repo.createCollection(name, description) }
    fun opened() { _created.value = null }
    fun setVisible(c: CollectionItem, on: Boolean) = act<Any>(if (on) "${c.name} is shown on the store" else "${c.name} is hidden") { repo.bulk(listOf(c.id), if (on) "ACTIVATE" else "DEACTIVATE") }
    fun duplicate(c: CollectionItem) = act<Any>("Copy made (hidden until you show it)") { repo.bulk(listOf(c.id), "DUPLICATE") }
}

/** One collection being edited: the fields and the products in their order, saved together like the web editor. */
data class CollectionForm(
    val name: String = "", val slug: String = "", val description: String = "", val imageUrl: String? = null, val isActive: Boolean = true,
    val seoTitle: String = "", val seoDescription: String = "", val products: List<CollectionProductRef> = emptyList(),
)

@HiltViewModel
class CollectionEditorViewModel @Inject constructor(
    private val repo: CatalogRepository,
    private val products: ProductsRepository,
    saved: SavedStateHandle,
) : LoaderViewModel<CollectionDetail>() {
    val id: String = checkNotNull(saved["id"])
    private val _form = MutableStateFlow<CollectionForm?>(null)
    val form: StateFlow<CollectionForm?> = _form.asStateFlow()
    private val _dirty = MutableStateFlow(false)
    val dirty: StateFlow<Boolean> = _dirty.asStateFlow()
    private val _deleted = MutableStateFlow(false)
    val deleted: StateFlow<Boolean> = _deleted.asStateFlow()
    private val _uploading = MutableStateFlow(false)
    val uploading: StateFlow<Boolean> = _uploading.asStateFlow()
    init { load() }
    override suspend fun fetch(): ApiResult<CollectionDetail> = repo.collection(id).also { r ->
        if (r is ApiResult.Success) { val c = r.data; _form.value = CollectionForm(c.name, c.slug, c.description.orEmpty(), c.imageUrl, c.isActive, c.seoTitle.orEmpty(), c.seoDescription.orEmpty(), c.products.map { it.product }); _dirty.value = false }
    }
    fun edit(change: (CollectionForm) -> CollectionForm) { _form.value = _form.value?.let(change); _dirty.value = true }
    fun addProducts(rows: List<ProductRow>) = edit { f -> f.copy(products = f.products + rows.filter { r -> f.products.none { it.id == r.id } }.map { CollectionProductRef(it.id, it.name, it.slug, it.sku, it.status, it.basePrice, it.images.take(1)) }) }
    fun remove(p: CollectionProductRef) = edit { f -> f.copy(products = f.products.filter { it.id != p.id }) }
    fun move(p: CollectionProductRef, by: Int) = edit { f ->
        val list = f.products.toMutableList(); val i = list.indexOfFirst { it.id == p.id }; val j = (i + by).coerceIn(0, list.lastIndex)
        if (i >= 0 && i != j) { list.removeAt(i); list.add(j, p) }
        f.copy(products = list)
    }
    fun uploadImage(uri: Uri) = viewModelScope.launch {
        _uploading.value = true
        when (val r = products.uploadImage(uri, _form.value?.name.orEmpty(), prefix = "collection")) {
            is ApiResult.Success -> edit { it.copy(imageUrl = r.data.url) }
            is ApiResult.Failure -> say(r.error.message)
        }
        _uploading.value = false
    }
    fun save() {
        val f = _form.value ?: return
        act<Any>("Saved") {
            repo.saveCollection(id, CollectionPatch(f.name.trim(), f.slug, f.description.trim().ifBlank { null }, f.imageUrl, f.isActive, f.seoTitle.trim().ifBlank { null }, f.seoDescription.trim().ifBlank { null }, f.products.map { it.id }))
        }
    }
    fun delete() = act("Collection deleted", reload = false, onSuccess = { _: Any -> _deleted.value = true }) { repo.deleteCollection(id) }
}

/** Searching the catalogue to add products (to a collection or a bundle). */
@HiltViewModel
class ProductPickerViewModel @Inject constructor(private val products: ProductsRepository) : ViewModel() {
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()
    private val _results = MutableStateFlow<LoadState<List<ProductRow>>>(LoadState.Loading)
    val results: StateFlow<LoadState<List<ProductRow>>> = _results.asStateFlow()
    private var job: Job? = null
    init { run() }
    fun search(text: String) { _query.value = text; job?.cancel(); job = viewModelScope.launch { delay(300); run() } }
    private fun run() {
        job = viewModelScope.launch {
            _results.value = when (val r = products.list("ALL", _query.value, 1)) {
                is ApiResult.Success -> LoadState.Ready(r.data.rows)
                is ApiResult.Failure -> LoadState.Failed(r.error)
            }
        }
    }
}

@HiltViewModel
class BundlesViewModel @Inject constructor(private val repo: CatalogRepository) : LoaderViewModel<BundlesOverview>() {
    init { load() }
    override suspend fun fetch() = repo.bundles()
    private fun now() = (state.value as? LoadState.Ready)?.data
    private fun save(enabled: Boolean, bundles: List<BundleRecord>, done: String) = act<Any>(done) { repo.saveBundles(BundleConfig(enabled, bundles)) }
    fun setEnabled(on: Boolean) { val o = now() ?: return; save(on, o.bundles.map { it.toRecord() }, if (on) "Bundles are on" else "Bundles are off") }
    fun setActive(b: BundleView, on: Boolean) { val o = now() ?: return; save(o.enabled, o.bundles.map { if (it.id == b.id) it.toRecord().copy(active = on) else it.toRecord() }, if (on) "Bundle on" else "Bundle off") }
    fun remove(b: BundleView) { val o = now() ?: return; save(o.enabled, o.bundles.filter { it.id != b.id }.map { it.toRecord() }, "Bundle removed") }
    fun put(record: BundleRecord) {
        val o = now() ?: return
        val exists = o.bundles.any { it.id == record.id }
        save(o.enabled, if (exists) o.bundles.map { if (it.id == record.id) record else it.toRecord() } else o.bundles.map { it.toRecord() } + record, if (exists) "Saved" else "Bundle added")
    }
}

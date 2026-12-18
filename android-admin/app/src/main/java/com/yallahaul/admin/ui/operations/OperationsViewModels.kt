package com.yallahaul.admin.ui.operations

import com.yallahaul.admin.core.data.IdentityRepository
import com.yallahaul.admin.core.data.OperationsRepository
import com.yallahaul.admin.core.model.DraftOrder
import com.yallahaul.admin.core.model.ProductNames
import com.yallahaul.admin.core.model.PurchaseOrder
import com.yallahaul.admin.core.model.PurchaseOrderPatch
import com.yallahaul.admin.core.model.ReturnAction
import com.yallahaul.admin.core.model.ReturnRequestRow
import com.yallahaul.admin.core.model.StockTransfer
import com.yallahaul.admin.core.model.Supplier
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject

/** Returns from the website (customers) and the till; refunds go through "Confirm it's you". */
@HiltViewModel
class ReturnsViewModel @Inject constructor(private val repo: OperationsRepository, identity: IdentityRepository) : LoaderViewModel<List<ReturnRequestRow>>(identity) {
    private val _status = MutableStateFlow("REQUESTED")
    val status: StateFlow<String> = _status.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.returns(_status.value.takeIf { it != "ALL" })
    fun filter(status: String) { if (status != _status.value) { _status.value = status; load() } }
    fun approve(r: ReturnRequestRow) = act<Any>("Return approved; the customer is told") { repo.returnAction(r.id, ReturnAction("approve")) }
    fun reject(r: ReturnRequestRow, note: String?) = act<Any>("Return declined; the customer is told") { repo.returnAction(r.id, ReturnAction("reject", note = note)) }
    fun receive(r: ReturnRequestRow, refundCents: Long, restock: Boolean, conditions: Map<String, String>) =
        act<Any>(if (refundCents > 0) "Received and refunded" else "Return received") { repo.returnAction(r.id, ReturnAction("receive", refundAmount = refundCents, restock = restock, itemConditions = conditions)) }
}

@HiltViewModel
class DraftsViewModel @Inject constructor(private val repo: OperationsRepository) : LoaderViewModel<List<DraftOrder>>() {
    init { load() }
    override suspend fun fetch() = repo.drafts()
    fun sendInvoice(d: DraftOrder) = act<Any>("Invoice sent to ${d.email}") { repo.sendInvoice(d.id) }
    fun complete(d: DraftOrder) = act<Any>("Order created from ${d.orderNumber}") { repo.completeDraft(d.id) }
    fun cancel(d: DraftOrder) = act<Any>("Draft cancelled") { repo.cancelDraft(d.id) }
}

@HiltViewModel
class PurchaseOrdersViewModel @Inject constructor(private val repo: OperationsRepository) : LoaderViewModel<Pair<List<PurchaseOrder>, ProductNames>>() {
    init { load() }
    override suspend fun fetch() = repo.purchaseOrders()
    fun update(po: PurchaseOrder, body: PurchaseOrderPatch, done: String) = act<Any>(done) { repo.updatePurchaseOrder(po.id, body) }
}

@HiltViewModel
class TransfersViewModel @Inject constructor(private val repo: OperationsRepository) : LoaderViewModel<Pair<List<StockTransfer>, ProductNames>>() {
    init { load() }
    override suspend fun fetch() = repo.transfers()
    fun setStatus(t: StockTransfer, status: String, done: String) = act<Any>(done) { repo.updateTransfer(t.id, status) }
}

@HiltViewModel
class SuppliersViewModel @Inject constructor(private val repo: OperationsRepository) : LoaderViewModel<List<Supplier>>() {
    init { load() }
    override suspend fun fetch() = repo.suppliers()
    fun save(list: List<Supplier>, done: String) = act<Any>(done) { repo.saveSuppliers(list) }
}

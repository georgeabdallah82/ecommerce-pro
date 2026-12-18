package com.yallahaul.admin.ui.moreadmin

import androidx.lifecycle.viewModelScope
import com.yallahaul.admin.core.data.MoreAdminRepository
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltViewModel
class DeliveriesViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<DeliverySheet>() {
    private val _selected = MutableStateFlow<Set<String>>(emptySet())
    /** Orders ticked to give to a driver together. */
    val selected: StateFlow<Set<String>> = _selected.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.deliveries()
    fun toggle(id: String) { _selected.value = _selected.value.let { if (id in it) it - id else it + id } }
    fun clear() { _selected.value = emptySet() }
    fun assign(orderIds: List<String>, driver: SheetDriver?) = act("", onSuccess = { r: AssignResult ->
        _selected.value = emptySet()
        say(when { r.updated == 0 -> "Nothing changed: those orders are no longer on their way"; driver == null -> "Driver taken off ${r.updated} order${if (r.updated == 1) "" else "s"}"; else -> "${r.updated} order${if (r.updated == 1) "" else "s"} given to ${driver.name}" })
    }) { repo.assign(orderIds, driver?.id) }
}

@HiltViewModel
class DriversViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<List<Driver>>() {
    init { load() }
    override suspend fun fetch() = repo.drivers()
    fun save(body: DriverBody) = act<Any>(if (body.id == null) "Driver added" else "Saved") { repo.saveDriver(body) }
    fun newLink(d: Driver) = act<Any>("New link made; the old one no longer works") { repo.saveDriver(DriverBody(d.id, newLink = true)) }
    fun setActive(d: Driver, on: Boolean) = act<Any>(if (on) "${d.name} is on" else "${d.name} is off") { repo.saveDriver(DriverBody(d.id, active = on)) }
    fun delete(d: Driver) = act<Any>("${d.name} removed") { repo.deleteDriver(d.id) }
    fun cashReceived(d: Driver) = act("", onSuccess = { r: SettleResult -> say("Cash from ${r.orders} deliver${if (r.orders == 1) "y" else "ies"} marked as received") }) { repo.settle(d) }
}

@HiltViewModel
class UnfinishedViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<UnfinishedCheckouts>() {
    init { load() }
    override suspend fun fetch() = repo.unfinished()
    /** The WhatsApp chat was opened from the app: noted like on the website, quietly. */
    fun whatsappOpened(c: UnfinishedCheckout) = act<Any>("") { repo.checkoutAction(c.id, "whatsapp") }
    fun dismiss(c: UnfinishedCheckout) = act<Any>("Removed from the list") { repo.checkoutAction(c.id, "dismiss") }
    fun email(c: UnfinishedCheckout) = act<Any>("Reminder email sent") { repo.checkoutEmail(c.id) }
}

@HiltViewModel
class WholesaleViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<List<WholesaleInquiry>>() {
    init { load() }
    override suspend fun fetch() = repo.wholesale()
    fun setStatus(w: WholesaleInquiry, status: String) = act<Any>("Saved") { repo.setWholesaleStatus(w.id, status) }
    fun delete(w: WholesaleInquiry) = act<Any>("Inquiry deleted") { repo.deleteWholesale(w.id) }
}

@HiltViewModel
class BlockedViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<List<BlockedPhone>>() {
    init { load() }
    override suspend fun fetch() = repo.blocked()
    fun block(phone: String, note: String?) = act<Any>("Number blocked; it can't place orders") { repo.block(phone, note) }
    fun unblock(p: BlockedPhone) = act<Any>("Number can order again") { repo.unblock(p.phone) }
}

data class VisitorsData(val live: LiveReport, val today: TodayReport)

@HiltViewModel
class VisitorsViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<VisitorsData>() {
    private var polling: Job? = null
    init { load() }
    override suspend fun fetch(): ApiResult<VisitorsData> = coroutineScope {
        val live = async { repo.live() }
        val today = async { repo.today() }
        val l = live.await(); val t = today.await()
        when {
            l is ApiResult.Failure -> l
            t is ApiResult.Failure -> t
            else -> ApiResult.Success(VisitorsData((l as ApiResult.Success).data, (t as ApiResult.Success).data))
        }
    }
    /** Who is online now, every 15 seconds while the screen is open (as on the website). */
    fun startPolling() {
        if (polling?.isActive == true) return
        polling = viewModelScope.launch { while (isActive) { delay(15_000); reloadQuietly() } }
    }
    fun stopPolling() { polling?.cancel(); polling = null }
}

@HiltViewModel
class SearchesViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<SearchReport>() {
    private val _days = MutableStateFlow(30)
    val days: StateFlow<Int> = _days.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.searches(_days.value)
    fun setDays(d: Int) { if (d != _days.value) { _days.value = d; load() } }
}

@HiltViewModel
class SegmentsViewModel @Inject constructor(private val repo: MoreAdminRepository) : LoaderViewModel<List<CustomerSegment>>() {
    init { load() }
    override suspend fun fetch() = repo.segments()
    fun recompute(s: CustomerSegment) = act("", onSuccess = { r: RecomputeResult -> say(if (r.added == 0) "Up to date: no new customers match" else "${r.added} customer${if (r.added == 1) "" else "s"} added") }) { repo.recompute(s.id) }
}

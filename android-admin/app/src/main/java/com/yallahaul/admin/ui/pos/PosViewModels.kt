package com.yallahaul.admin.ui.pos

import androidx.lifecycle.SavedStateHandle
import com.yallahaul.admin.core.data.IdentityRepository
import com.yallahaul.admin.core.data.PosAdminRepository
import com.yallahaul.admin.core.model.CloseShiftRequest
import com.yallahaul.admin.core.model.CloseShiftResponse
import com.yallahaul.admin.core.model.PosAccountsResponse
import com.yallahaul.admin.core.model.PosDayResponse
import com.yallahaul.admin.core.model.PosHistory
import com.yallahaul.admin.core.model.PosRateRequest
import com.yallahaul.admin.core.model.PosRatesResponse
import com.yallahaul.admin.core.model.PosRegistersResponse
import com.yallahaul.admin.core.model.PosShiftsResponse
import com.yallahaul.admin.core.model.PosStaffRequest
import com.yallahaul.admin.core.model.PosStaffResponse
import com.yallahaul.admin.core.model.RegisterRequest
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.LocalDate
import javax.inject.Inject

/** Sessions: who has a drawer open now, and the recent shifts with their counts. A manager can end one left open. */
@HiltViewModel
class PosSessionsViewModel @Inject constructor(private val repo: PosAdminRepository, identity: IdentityRepository) : LoaderViewModel<PosShiftsResponse>(identity) {
    private val _closed = MutableStateFlow<CloseShiftResponse?>(null)
    val closed: StateFlow<CloseShiftResponse?> = _closed.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.shifts()
    fun close(body: CloseShiftRequest) = act("Shift ended", onSuccess = { r: CloseShiftResponse -> _closed.value = r }) { repo.closeShift(body) }
    fun dismissResult() { _closed.value = null }
}

@HiltViewModel
class PosDayViewModel @Inject constructor(private val repo: PosAdminRepository) : LoaderViewModel<PosDayResponse>() {
    private val _day = MutableStateFlow(LocalDate.now())
    val day: StateFlow<LocalDate> = _day.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.day(_day.value.toString())
    fun shift(days: Long) { val next = _day.value.plusDays(days); if (!next.isAfter(LocalDate.now())) { _day.value = next; load() } }
}

/** One of the POS lists over the last N days, with a search: invoices, payments, returns, approvals or voids. */
@HiltViewModel
class PosHistoryViewModel @Inject constructor(private val repo: PosAdminRepository, saved: SavedStateHandle) : LoaderViewModel<PosHistory<*>>() {
    val kind: String = checkNotNull(saved["kind"])
    private val _days = MutableStateFlow(7)
    val days: StateFlow<Int> = _days.asStateFlow()
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()
    init { load() }
    override suspend fun fetch(): ApiResult<PosHistory<*>> {
        val to = LocalDate.now(); val from = to.minusDays((_days.value - 1).toLong())
        val q = _query.value
        return when (kind) {
            "invoices" -> repo.invoices(from.toString(), to.toString(), q)
            "payments" -> repo.payments(from.toString(), to.toString(), q)
            "returns" -> repo.returns(from.toString(), to.toString(), q)
            "voids" -> repo.voids(from.toString(), to.toString(), q)
            else -> repo.approvals(from.toString(), to.toString(), q)
        }
    }
    fun setDays(days: Int) { if (days != _days.value) { _days.value = days; load() } }
    fun search(text: String) { _query.value = text }
}

@HiltViewModel
class PosAccountsViewModel @Inject constructor(private val repo: PosAdminRepository) : LoaderViewModel<PosAccountsResponse>() {
    init { load() }
    override suspend fun fetch() = repo.accounts()
}

@HiltViewModel
class PosRegistersViewModel @Inject constructor(private val repo: PosAdminRepository) : LoaderViewModel<PosRegistersResponse>() {
    init { load() }
    override suspend fun fetch() = repo.registers()
    fun add(name: String) = act<Any>("Register added") { repo.addRegister(name) }
    fun rename(id: String, name: String) = act<Any>("Register renamed") { repo.updateRegister(RegisterRequest(id = id, name = name)) }
    fun setStatus(id: String, retired: Boolean) = act<Any>(if (retired) "Register retired" else "Register back in use") { repo.updateRegister(RegisterRequest(id = id, status = if (retired) "RETIRED" else "ACTIVE")) }
}

@HiltViewModel
class PosStaffViewModel @Inject constructor(private val repo: PosAdminRepository) : LoaderViewModel<PosStaffResponse>() {
    init { load() }
    override suspend fun fetch() = repo.staff()
    fun save(body: PosStaffRequest) = act<Any>("Saved") { repo.saveStaff(body) }
}

@HiltViewModel
class PosRateViewModel @Inject constructor(private val repo: PosAdminRepository) : LoaderViewModel<PosRatesResponse>() {
    init { load() }
    override suspend fun fetch() = repo.rates()
    fun set(lbpPerUsd: Long, note: String?) = act<Any>("New rate in use from now") { repo.setRate(PosRateRequest(lbpPerUsd, note)) }
}

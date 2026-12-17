package com.yallahaul.admin.ui.reports

import com.yallahaul.admin.core.data.ReportsRepository
import com.yallahaul.admin.core.model.AdSpendRequest
import com.yallahaul.admin.core.model.AnalyticsResponse
import com.yallahaul.admin.core.model.ExpenseRequest
import com.yallahaul.admin.core.model.PaymentReviewsResponse
import com.yallahaul.admin.core.model.ProfitResponse
import com.yallahaul.admin.core.model.TillResponse
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject

/** A report over the last N days; changing the range reloads it. */
abstract class RangedReportViewModel<T> : LoaderViewModel<T>() {
    private val _days = MutableStateFlow(30)
    val days: StateFlow<Int> = _days.asStateFlow()
    protected val currentDays get() = _days.value
    fun setDays(days: Int) { if (days != _days.value) { _days.value = days; load() } }
}

@HiltViewModel
class OverviewViewModel @Inject constructor(private val repo: ReportsRepository) : RangedReportViewModel<AnalyticsResponse>() {
    init { load() }
    override suspend fun fetch() = repo.overview(currentDays)
}

@HiltViewModel
class ProfitViewModel @Inject constructor(private val repo: ReportsRepository) : RangedReportViewModel<ProfitResponse>() {
    init { load() }
    override suspend fun fetch() = repo.profit(currentDays)
    fun addExpense(body: ExpenseRequest) = act<Any>("Cost added") { repo.addExpense(body) }
    fun stopExpense(id: String, endsOn: String) = act<Any>("Monthly cost stopped") { repo.endExpense(id, endsOn) }
    fun deleteExpense(id: String) = act<Any>("Cost removed") { repo.deleteExpense(id) }
    fun addAdSpend(body: AdSpendRequest) = act<Any>("Ad spend saved") { repo.addAdSpend(body) }
    fun deleteAdSpend(id: String) = act<Any>("Ad spend removed") { repo.deleteAdSpend(id) }
}

@HiltViewModel
class ShopSalesViewModel @Inject constructor(private val repo: ReportsRepository) : RangedReportViewModel<TillResponse>() {
    init { load() }
    override suspend fun fetch() = repo.shopSales(currentDays)
}

@HiltViewModel
class PaymentReviewsViewModel @Inject constructor(private val repo: ReportsRepository) : LoaderViewModel<PaymentReviewsResponse>() {
    init { load() }
    override suspend fun fetch() = repo.paymentReviews()
}

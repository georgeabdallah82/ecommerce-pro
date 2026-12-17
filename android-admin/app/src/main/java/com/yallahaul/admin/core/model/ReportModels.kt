package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable
import kotlin.math.roundToLong

// Reports and money (the web admin's Reports pages). Money is in minor units (cents). Some report figures are shares
// of a total and can arrive with a fraction, so they are read as Double and rounded only for display ([cents]).

fun Double.cents(): Long = roundToLong()

@Serializable data class ReportRange(val since: String = "", val until: String = "", val days: Int = 0)

// ---------- Overview (GET /api/admin/analytics) ----------

@Serializable
data class AnalyticsResponse(
    val periodDays: Int = 0,
    val granularity: String = "day",
    val kpis: AnalyticsKpis = AnalyticsKpis(),
    val series: List<AnalyticsPoint> = emptyList(),
    val previousSeries: List<AnalyticsPoint> = emptyList(),
    val topProducts: List<AnalyticsTopProduct> = emptyList(),
    val lowStock: List<AnalyticsLowStock> = emptyList(),
)

@Serializable
data class AnalyticsKpis(
    val revenue: Double = 0.0, val previousRevenue: Double = 0.0, val revenueChange: Double = 0.0,
    val orders: Int = 0, val ordersChange: Double = 0.0,
    val averageOrderValue: Double = 0.0, val averageOrderValueChange: Double = 0.0,
    val itemsSold: Int = 0, val itemsSoldChange: Double = 0.0,
    val newCustomers: Int = 0, val newCustomersChange: Double = 0.0,
    val returningCustomerRate: Double = 0.0, val returningCustomerRateChange: Double = 0.0,
    val discountGiven: Double = 0.0,
    val grossProfit: Double = 0.0, val grossProfitChange: Double = 0.0, val salesWithoutCost: Double = 0.0,
    val marginPercent: Double = 0.0, val marginPercentChange: Double = 0.0,
    val products: Int = 0, val inventoryValue: Double = 0.0, val inventoryUnits: Int = 0,
)

@Serializable data class AnalyticsPoint(val date: String = "", val revenue: Double = 0.0, val orders: Int = 0, val items: Int = 0, val newCustomers: Int = 0)
@Serializable data class AnalyticsTopProduct(val productId: String = "", val name: String = "", val quantity: Int = 0, val sales: Double = 0.0)
@Serializable data class AnalyticsLowStock(val id: String = "", val product: String = "", val sku: String? = null, val variant: String? = null, val available: Int = 0, val threshold: Int = 0)

// ---------- Profit (GET /api/admin/reports/profit) ----------

@Serializable
data class ProfitResponse(
    val range: ReportRange = ReportRange(),
    val report: ProfitReport = ProfitReport(),
    val expenseList: List<Expense> = emptyList(),
    val adSpend: List<AdSpendRow> = emptyList(),
    val canEdit: Boolean = false,
    val truncated: Boolean = false,
)

@Serializable data class OrdersValue(val orders: Int = 0, val value: Double = 0.0)
@Serializable data class SalesPart(val orders: Int = 0, val sales: Double = 0.0, val salesExTax: Double = 0.0, val productCost: Double = 0.0)
@Serializable data class MissingCost(val productId: String = "", val name: String = "", val units: Int = 0, val sales: Double = 0.0)
@Serializable data class ProductCostSummary(val total: Double = 0.0, val missing: List<MissingCost> = emptyList(), val missingSales: Double = 0.0)
@Serializable data class PerOrderCost(val perOrder: Double? = null, val orders: Int = 0, val total: Double? = null)
@Serializable data class ExpenseLine(val id: String = "", val name: String = "", val monthly: Boolean = false, val amount: Double = 0.0)
@Serializable data class ExpensesSummary(val total: Double = 0.0, val lines: List<ExpenseLine> = emptyList())
@Serializable data class PlatformTotal(val platform: String = "", val total: Double = 0.0)
@Serializable data class AdSpendSummary(val total: Double = 0.0, val byPlatform: List<PlatformTotal> = emptyList(), val entries: Int = 0, val otherCurrency: Int = 0)
@Serializable data class ProfitTotals(val collectedSoFar: Double = 0.0, val ifUnpaidCollected: Double = 0.0)
@Serializable data class ProductProfit(val productId: String = "", val name: String = "", val units: Int = 0, val freeUnits: Int = 0, val sales: Double = 0.0, val cost: Double? = null, val profit: Double? = null, val margin: Double? = null)

@Serializable
data class ProfitReport(
    val currency: String = "USD",
    val ordersPlaced: Int = 0,
    val otherCurrencyOrders: Int = 0,
    val grossOrderValue: Double = 0.0,
    val cancelled: OrdersValue = OrdersValue(),
    val refunded: Double = 0.0,
    val netSales: Double = 0.0,
    val taxIncluded: Double = 0.0,
    val shippingCharged: Double = 0.0,
    val discounts: Double = 0.0,
    val collected: SalesPart = SalesPart(),
    val unpaidCod: SalesPart = SalesPart(),
    val unpaidOther: SalesPart = SalesPart(),
    val productCost: ProductCostSummary = ProductCostSummary(),
    val delivery: PerOrderCost = PerOrderCost(),
    val packaging: PerOrderCost = PerOrderCost(),
    val expenses: ExpensesSummary = ExpensesSummary(),
    val byProduct: List<ProductProfit> = emptyList(),
    val adSpend: AdSpendSummary = AdSpendSummary(),
    val profit: ProfitTotals = ProfitTotals(),
    val estimated: Boolean = false,
    val missing: List<String> = emptyList(),
)

@Serializable data class Expense(val id: String, val name: String = "", val amount: Long = 0, val currency: String = "USD", val monthly: Boolean = true, val startsOn: String = "", val endsOn: String? = null)
@Serializable data class AdSpendRow(val id: String, val date: String = "", val platform: String = "", val amount: Long = 0, val currency: String = "USD", val note: String? = null)

@Serializable data class ExpenseRequest(val name: String, val amount: Long, val monthly: Boolean, val startsOn: String, val endsOn: String? = null)
@Serializable data class ExpenseEndRequest(val id: String, val endsOn: String?)
@Serializable data class AdSpendRequest(val date: String, val platform: String, val amount: Long, val note: String? = null)

// ---------- Shop (till) sales (GET /api/admin/reports/till) ----------

@Serializable data class TillResponse(val range: ReportRange = ReportRange(), val report: TillReport = TillReport())

@Serializable
data class TillReport(
    val summary: TillSummary = TillSummary(),
    val channels: TillChannels = TillChannels(),
    val methods: List<MethodAmount> = emptyList(),
    val refundMethods: List<MethodAmount> = emptyList(),
    val cashiers: List<TillGroup> = emptyList(),
    val registers: List<TillGroup> = emptyList(),
    val days: List<TillDay> = emptyList(),
    val hours: List<TillHour> = emptyList(),
    val products: List<TillProduct> = emptyList(),
    val currency: String = "USD",
    val timezone: String = "",
)

@Serializable
data class TillSummary(
    val sales: Int = 0, val gross: Double = 0.0, val discounts: Double = 0.0, val items: Int = 0,
    val refunds: Double = 0.0, val refundCount: Int = 0, val net: Double = 0.0, val average: Double = 0.0,
    val cost: Double = 0.0, val profit: Double = 0.0, val margin: Double = 0.0, val costMissingUnits: Int = 0, val lbpTaken: Double = 0.0,
)
@Serializable data class ChannelTotals(val orders: Int = 0, val net: Double = 0.0, val average: Double = 0.0)
@Serializable data class TillChannels(val till: ChannelTotals = ChannelTotals(), val online: ChannelTotals = ChannelTotals(), val tillShare: Double = 0.0)
@Serializable data class MethodAmount(val method: String = "", val amount: Double = 0.0)
@Serializable data class TillGroup(val name: String = "", val sales: Int = 0, val gross: Double = 0.0, val discounts: Double = 0.0, val refunds: Double = 0.0, val refundCount: Int = 0, val net: Double = 0.0, val average: Double = 0.0)
@Serializable data class TillDay(val day: String = "", val sales: Int = 0, val gross: Double = 0.0, val net: Double = 0.0)
@Serializable data class TillHour(val hour: Int = 0, val sales: Int = 0, val gross: Double = 0.0)
@Serializable data class TillProduct(val productId: String = "", val name: String = "", val units: Int = 0, val returned: Int = 0, val sales: Double = 0.0, val refunded: Double = 0.0, val net: Double = 0.0, val cost: Double? = null, val profit: Double? = null)

// ---------- Payments to review (GET /api/mobile/v1/payment-reviews) ----------

@Serializable data class PaymentReviewsResponse(val rows: List<PaymentReview> = emptyList())
@Serializable
data class PaymentReview(
    val id: String, val orderNumber: String = "", val grandTotal: Long = 0, val currency: String = "USD",
    val status: String = "", val paymentStatus: String = "", val email: String? = null,
    val createdAt: String = "", val flaggedAt: String = "", val reason: String = "",
)

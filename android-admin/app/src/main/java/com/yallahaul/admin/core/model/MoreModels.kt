package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// The last admin modules: delivery sheet and drivers, unfinished checkouts, wholesale inquiries, blocked numbers,
// live visitors, searches and customer segments.

@Serializable
data class SheetOrder(
    val id: String, val orderNumber: String = "", val status: String = "", val paymentMethod: String = "", val paymentStatus: String = "",
    val total: Long = 0, val collect: Long = 0, val currency: String = "USD", val driverId: String? = null, val area: String = "",
    val address: String = "", val customer: String = "", val phone: String = "", val items: String = "", val mapsUrl: String? = null, val createdAt: String = "",
)
@Serializable data class SheetDriver(val id: String, val name: String = "", val phone: String = "")
@Serializable data class DeliveredToday(val id: String, val orderNumber: String = "", val total: Long = 0, val collect: Long = 0, val currency: String = "USD")
@Serializable
data class DeliverySheet(
    val dayLabel: String = "", val orders: List<SheetOrder> = emptyList(), val drivers: List<SheetDriver> = emptyList(),
    val deliveredToday: List<DeliveredToday> = emptyList(),
)
@Serializable data class AssignBody(val orderIds: List<String>, val driverId: String?)
@Serializable data class AssignResult(val updated: Int = 0)

@Serializable data class DriverCash(val id: String, val orderNumber: String = "", val amount: Long = 0, val deliveredAt: String = "")
@Serializable
data class Driver(
    val id: String, val name: String = "", val phone: String = "", val active: Boolean = true, val link: String = "", val expiresAt: String? = null,
    val outCount: Int = 0, val outCollect: Long = 0, val cash: List<DriverCash> = emptyList(), val delivered30: Int = 0, val currency: String = "USD",
) { val cashTotal: Long get() = cash.sumOf { it.amount } }
@Serializable data class DriversResponse(val drivers: List<Driver> = emptyList())
@Serializable data class DriverBody(val id: String? = null, val name: String? = null, val phone: String? = null, val active: Boolean? = null, val newLink: Boolean? = null)
@Serializable data class SettleBody(val driverId: String, val orderIds: List<String>)
@Serializable data class SettleResult(val orders: Int = 0, val amount: Long = 0)

@Serializable data class CartLine(val name: String = "", val quantity: Int = 0, val unitPrice: Long = 0)
@Serializable
data class UnfinishedCheckout(
    val id: String, val name: String? = null, val phone: String? = null, val email: String? = null, val lines: List<CartLine> = emptyList(),
    val subtotal: Long = 0, val currency: String = "USD", val place: String? = null, val mapUrl: String? = null, val lastActivity: String = "",
    val whatsappAt: String? = null, val emailSent: Boolean = false, val emailSentAt: String? = null, val whatsappUrl: String? = null,
)
@Serializable data class UnfinishedCheckouts(val days: Int = 14, val recovered: Int = 0, val rows: List<UnfinishedCheckout> = emptyList())
@Serializable data class CheckoutAction(val id: String, val action: String)

@Serializable
data class WholesaleInquiry(
    val id: String, val businessName: String = "", val contactName: String = "", val email: String = "", val phone: String = "",
    val city: String? = null, val interest: String? = null, val message: String? = null, val status: String = "NEW", val handledAt: String? = null, val createdAt: String = "",
)
@Serializable data class WholesaleList(val rows: List<WholesaleInquiry> = emptyList())
@Serializable data class StatusBody(val status: String)

@Serializable data class BlockedPhone(val phone: String, val note: String? = null, val blockedAt: String = "")
@Serializable data class BlockedPhones(val blocked: List<BlockedPhone> = emptyList())
@Serializable data class BlockBody(val phone: String, val note: String? = null, val unblock: Boolean? = null)

@Serializable
data class LiveVisitor(
    val id: String, val page: String = "", val stage: String = "", val stageLabel: String = "", val place: String = "", val source: String = "",
    val agent: String = "", val onSite: String = "", val pageViews: Int = 0, val cartItems: Int = 0, val cartValue: Long = 0, val cameBefore: Boolean = false, val name: String? = null,
)
@Serializable
data class LiveReport(
    val online: Int = 0, val byStage: Map<String, Int> = emptyMap(), val withCart: Int = 0, val cartValue: Long = 0, val currency: String = "USD",
    val visitors: List<LiveVisitor> = emptyList(),
)
@Serializable data class CountRow(val key: String = "", val count: Int = 0, val label: String? = null, val percent: Int? = null)
@Serializable data class FunnelRow(val stage: String = "", val count: Int = 0, val ofAll: Int = 0, val ofPrevious: Int = 0)
@Serializable data class TopPage(val path: String = "", val title: String = "", val views: Int = 0)
@Serializable
data class TodayReport(
    val currency: String = "USD", val visitors: Int = 0, val pageViews: Int = 0, val pagesPerVisit: String = "", val returningPercent: Int = 0,
    val ordersToday: Int = 0, val salesToday: Long = 0, val conversionPercent: Double = 0.0, val hourly: List<Int> = emptyList(),
    val funnel: List<FunnelRow> = emptyList(), val topPages: List<TopPage> = emptyList(), val sources: List<CountRow> = emptyList(), val devices: List<CountRow> = emptyList(),
)

@Serializable data class SearchTop(val query: String = "", val searches: Int = 0, val avgResults: Double = 0.0)
@Serializable data class SearchEmpty(val query: String = "", val searches: Int = 0)
@Serializable data class SearchReport(val days: Int = 30, val total: Int = 0, val noResults: Int = 0, val found: Int = 0, val top: List<SearchTop> = emptyList(), val empty: List<SearchEmpty> = emptyList())

@Serializable data class SegmentCount(val members: Int = 0)
@Serializable
data class CustomerSegment(val id: String, val name: String = "", val description: String? = null, val ruleJson: String = "", val updatedAt: String = "", val _count: SegmentCount = SegmentCount())
@Serializable data class SegmentCondition(val field: String = "", val operator: String = "", val value: kotlinx.serialization.json.JsonPrimitive = kotlinx.serialization.json.JsonPrimitive(""))
@Serializable data class SegmentRules(val conditions: List<SegmentCondition> = emptyList())
@Serializable data class RecomputeResult(val added: Int = 0)

package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// POS management (the web admin's POS pages, app/api/admin/pos/*). USD amounts are cents; LBP amounts are whole pounds.

// ---------- Sessions (shifts) and registers ----------

@Serializable
data class PosShiftRow(
    val id: String, val register: String = "", val cashier: String = "", val status: String = "",
    val openedAt: String = "", val closedAt: String? = null,
    val expectedUsd: Long? = null, val countedUsd: Long? = null, val expectedLbp: Long? = null, val countedLbp: Long? = null, val closeRate: Long? = null,
) { val open get() = status != "CLOSED" }
@Serializable data class PosShiftsResponse(val shifts: List<PosShiftRow> = emptyList())
@Serializable data class CloseShiftRequest(val id: String, val countedUsd: Long, val countedLbp: Long, val note: String)
@Serializable data class UsdLbp(val usd: Long? = null, val lbp: Long? = null)
@Serializable data class ShiftDifference(val usd: Long? = null, val lbp: Long? = null, val cents: Long? = null, val rate: Long? = null)
@Serializable data class ShiftReport(val expected: UsdLbp = UsdLbp(), val counted: UsdLbp? = null, val difference: ShiftDifference? = null)
@Serializable data class CloseShiftResponse(val report: ShiftReport = ShiftReport())

@Serializable data class RegisterShift(val id: String, val status: String = "", val cashierId: String = "", val openedAt: String = "")
@Serializable data class PosRegister(val id: String, val name: String = "", val status: String = "ACTIVE", val shifts: List<RegisterShift> = emptyList())
@Serializable data class PosRegistersResponse(val registers: List<PosRegister> = emptyList())
@Serializable data class RegisterRequest(val id: String? = null, val name: String? = null, val status: String? = null)

// ---------- Employees, rates, on-account customers ----------

@Serializable data class PosRegisterLite(val id: String, val name: String = "", val status: String = "ACTIVE")
@Serializable
data class PosStaffMember(
    val id: String, val name: String = "", val email: String = "", val role: String = "",
    val canDiscount: Boolean = false, val canApprove: Boolean = false, val owner: Boolean = false,
    val discountLimit: Double? = null, val registers: List<String> = emptyList(),
)
@Serializable data class PosStaffResponse(val registers: List<PosRegisterLite> = emptyList(), val staff: List<PosStaffMember> = emptyList(), val shopLimit: Double = 0.0)
@Serializable data class PosStaffRequest(val userId: String, val discountLimit: Double?, val registers: List<String>)

@Serializable data class PosRate(val id: String = "", val lbpPerUsd: Long = 0, val effectiveAt: String = "", val note: String? = null, val createdAt: String? = null)
@Serializable data class PosRatesResponse(val current: PosRate? = null, val history: List<PosRate> = emptyList())
@Serializable data class PosRateRequest(val lbpPerUsd: Long, val note: String? = null)

@Serializable data class AccountAging(val d30: Long = 0, val d60: Long = 0, val d90: Long = 0, val over90: Long = 0, val oldest: String? = null)
@Serializable
data class PosAccount(
    val userId: String, val name: String = "", val email: String? = null, val phone: String? = null,
    val limit: Long? = null, val balance: Long = 0, val available: Long? = null, val overLimit: Boolean = false,
    val lastPayment: String? = null, val lastActivity: String? = null, val aging: AccountAging = AccountAging(),
)
@Serializable data class AccountsTotals(val owed: Long = 0, val d30: Long = 0, val d60: Long = 0, val d90: Long = 0, val over90: Long = 0, val customers: Int = 0)
@Serializable data class PosAccountsResponse(val rows: List<PosAccount> = emptyList(), val totals: AccountsTotals = AccountsTotals())

// ---------- History lists (GET /api/admin/pos/history?list=...) ----------

@Serializable data class HistoryOptions(val cashiers: List<String> = emptyList(), val registers: List<String> = emptyList())
@Serializable data class PosHistory<T>(val kind: String = "", val from: String = "", val to: String = "", val timezone: String = "", val options: HistoryOptions = HistoryOptions(), val rows: List<T> = emptyList())

@Serializable data class SaleItem(val name: String = "", val sku: String? = null, val quantity: Int = 0, val unitPrice: Long = 0, val total: Long = 0)
@Serializable data class Tender(val method: String = "", val amount: Long = 0, val lbp: Long? = null)
@Serializable data class SaleCustomer(val name: String? = null, val email: String? = null, val phone: String? = null)
@Serializable
data class PosInvoice(
    val id: String, val number: String = "", val at: String = "", val status: String = "", val cashier: String? = null, val register: String? = null,
    val items: List<SaleItem> = emptyList(), val units: Int = 0, val subtotal: Long = 0, val discount: Long = 0, val total: Long = 0,
    val tenders: List<Tender> = emptyList(), val rate: Long? = null, val discountApprovedBy: String? = null, val customer: SaleCustomer? = null, val exchangeFrom: String? = null,
)
@Serializable data class PosPayment(val id: String, val at: String = "", val type: String = "", val sale: String? = null, val cashier: String? = null, val register: String? = null, val method: String = "", val amount: Long = 0, val lbp: Long? = null)
@Serializable data class ReturnItem(val name: String = "", val quantity: Int = 0, val condition: String? = null)
@Serializable
data class PosReturn(
    val id: String, val at: String = "", val orderNumber: String = "", val reason: String? = null, val amount: Long = 0, val cashier: String? = null,
    val approvedBy: String? = null, val register: String? = null, val items: List<ReturnItem> = emptyList(), val refund: List<Tender> = emptyList(), val exchangeOrderNumber: String? = null,
)
@Serializable data class PosApproval(val kind: String = "", val at: String = "", val what: String = "", val amount: Long? = null, val cashier: String? = null, val approvedBy: String? = null)
@Serializable data class PosVoid(val id: String, val at: String = "", val kind: String = "", val cashier: String = "", val register: String? = null, val name: String = "", val sku: String? = null, val quantity: Int = 0, val unitPrice: Long = 0, val value: Long = 0)

// ---------- Day report (GET /api/admin/reports/pos-day) ----------

@Serializable data class DayShift(val id: String, val register: String = "", val status: String = "", val openedAt: String = "", val closedAt: String? = null)
@Serializable data class VoidTotals(val count: Int = 0, val items: Int = 0, val value: Long = 0)
@Serializable data class DayVoids(val totals: VoidTotals = VoidTotals())
@Serializable data class TimelineEntry(val at: String = "", val kind: String = "", val text: String = "", val amount: Long? = null)
@Serializable data class RateChange(val at: String = "", val lbpPerUsd: Long = 0, val by: String? = null, val note: String? = null)
@Serializable
data class PosDayReport(
    val day: String = "", val timezone: String = "", val currency: String = "USD",
    val summary: TillReport = TillReport(), val shifts: List<DayShift> = emptyList(), val voids: DayVoids = DayVoids(),
    val approvals: List<PosApproval> = emptyList(), val rateChanges: List<RateChange> = emptyList(), val timeline: List<TimelineEntry> = emptyList(),
)
@Serializable data class PosDayResponse(val report: PosDayReport = PosDayReport())

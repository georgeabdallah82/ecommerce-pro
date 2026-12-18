package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Operations (the web admin's Returns, Draft orders, Purchase orders, Transfers and Suppliers pages).

// ---------- Returns ----------
@Serializable data class ReturnLine(val id: String, val orderItemId: String = "", val productId: String = "", val quantity: Int = 0, val condition: String? = null)
@Serializable data class ReturnOrderLine(val id: String, val name: String = "")
@Serializable data class ReturnOrder(val id: String, val orderNumber: String = "", val email: String? = null, val grandTotal: Long = 0, val currency: String = "USD", val status: String = "", val items: List<ReturnOrderLine> = emptyList())
@Serializable
data class ReturnRequestRow(
    val id: String, val orderId: String = "", val status: String = "", val reason: String? = null, val notes: String? = null,
    val refundAmount: Long = 0, val restock: Boolean = true, val receivedAt: String? = null, val createdAt: String = "",
    val cashierId: String? = null, val items: List<ReturnLine> = emptyList(), val order: ReturnOrder? = null,
) { val fromTill get() = cashierId != null }
@Serializable data class ReturnAction(val action: String, val note: String? = null, val refundAmount: Long? = null, val restock: Boolean? = null, val itemConditions: Map<String, String>? = null)

// ---------- Draft orders ----------
@Serializable data class DraftLine(val id: String, val name: String = "", val sku: String? = null, val quantity: Int = 0, val unitPrice: Long = 0, val totalPrice: Long = 0)
@Serializable
data class DraftOrder(
    val id: String, val orderNumber: String = "", val email: String = "", val phone: String? = null, val status: String = "DRAFT",
    val subtotal: Long = 0, val discountTotal: Long = 0, val shippingTotal: Long = 0, val taxTotal: Long = 0, val grandTotal: Long = 0, val currency: String = "USD",
    val notes: String? = null, val invoiceSentAt: String? = null, val completedOrderId: String? = null, val createdAt: String = "", val items: List<DraftLine> = emptyList(),
)
@Serializable data class CompletedDraft(val order: CompletedDraftOrder? = null)
@Serializable data class CompletedDraftOrder(val id: String = "", val orderNumber: String = "")

// ---------- Locations, purchase orders, transfers ----------
@Serializable data class StockLocation(val id: String, val name: String = "")
@Serializable data class PurchaseLine(val id: String, val productId: String = "", val variantId: String? = null, val quantityOrdered: Int = 0, val quantityReceived: Int = 0, val unitCost: Long = 0, val totalCost: Long = 0)
@Serializable
data class PurchaseOrder(
    val id: String, val number: String = "", val supplierName: String? = null, val status: String = "DRAFT", val currency: String = "USD", val totalCost: Long = 0,
    val orderedAt: String? = null, val receivedAt: String? = null, val notes: String? = null, val createdAt: String = "", val items: List<PurchaseLine> = emptyList(), val location: StockLocation? = null,
)
@Serializable data class ReceivedLine(val id: String, val received: Int)
@Serializable data class PurchaseOrderPatch(val status: String, val items: List<ReceivedLine>? = null)

@Serializable data class TransferLine(val id: String, val productId: String = "", val variantId: String? = null, val quantity: Int = 0, val received: Int = 0)
@Serializable
data class StockTransfer(
    val id: String, val reference: String = "", val status: String = "DRAFT", val notes: String? = null, val shippedAt: String? = null, val receivedAt: String? = null,
    val createdAt: String = "", val items: List<TransferLine> = emptyList(), val fromLocation: StockLocation? = null, val toLocation: StockLocation? = null,
)
@Serializable data class StatusPatch(val status: String)

@Serializable data class NameSku(val name: String = "", val sku: String? = null)
@Serializable data class ProductNames(val products: Map<String, NameSku> = emptyMap(), val variants: Map<String, NameSku> = emptyMap()) {
    fun of(productId: String, variantId: String?): String {
        val p = products[productId]?.name ?: "Product removed"
        val v = variantId?.let { variants[it]?.name }?.takeIf { it != "Default Title" }
        return if (v != null) "$p — $v" else p
    }
}

// ---------- Suppliers ----------
@Serializable data class Supplier(val name: String = "", val phone: String = "", val contact: String = "", val note: String = "")
@Serializable data class SuppliersBody(val suppliers: List<Supplier> = emptyList())

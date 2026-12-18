package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Collections and bundles (the web admin's Products > Collections and Products > Bundles).

@Serializable data class ProductCount(val products: Int = 0)
@Serializable
data class CollectionItem(
    val id: String, val name: String = "", val slug: String = "", val description: String? = null, val imageUrl: String? = null,
    val isActive: Boolean = true, val sortOrder: Int = 0, val seoTitle: String? = null, val seoDescription: String? = null,
    val _count: ProductCount = ProductCount(), val updatedAt: String = "",
)
@Serializable data class CollectionCounts(val all: Int = 0, val active: Int = 0, val inactive: Int = 0)
@Serializable data class CollectionList(val rows: List<CollectionItem> = emptyList(), val total: Int = 0, val counts: CollectionCounts = CollectionCounts())

/** A product inside a collection, as the server lists it (no cost or stock). */
@Serializable
data class CollectionProductRef(val id: String, val name: String = "", val slug: String = "", val sku: String? = null, val status: String = "", val basePrice: Long = 0, val images: List<ProductImage> = emptyList())
@Serializable data class CollectionEntry(val product: CollectionProductRef)
@Serializable
data class CollectionDetail(
    val id: String, val name: String = "", val slug: String = "", val description: String? = null, val imageUrl: String? = null,
    val isActive: Boolean = true, val seoTitle: String? = null, val seoDescription: String? = null, val products: List<CollectionEntry> = emptyList(),
)
@Serializable data class CollectionDetailResponse(val collection: CollectionDetail)
@Serializable data class NewCollection(val name: String, val description: String? = null)
@Serializable data class CollectionCreated(val collection: CollectionItem)
@Serializable
data class CollectionPatch(
    val name: String, val slug: String, val description: String?, val imageUrl: String?, val isActive: Boolean,
    val seoTitle: String?, val seoDescription: String?, val productIds: List<String>,
)
@Serializable data class CollectionBulk(val action: String = "bulk", val ids: List<String>, val bulkAction: String)

@Serializable data class BundleItem(val productId: String, val variantId: String? = null, val quantity: Int = 1)
@Serializable
data class BundleItemView(
    val productId: String, val variantId: String? = null, val quantity: Int = 1, val name: String = "", val price: Long? = null,
    val image: String? = null, val forSale: Boolean = true,
) { fun toItem() = BundleItem(productId, variantId, quantity) }
@Serializable
data class BundleView(
    val id: String, val name: String = "", val description: String = "", val active: Boolean = true, val price: Long = 0,
    val items: List<BundleItemView> = emptyList(), val fullPrice: Long = 0, val saving: Long = 0, val shown: Boolean = false, val hiddenReason: String? = null,
) { fun toRecord() = BundleRecord(id, name, description, active, price, items.map { it.toItem() }) }
@Serializable data class BundlesOverview(val enabled: Boolean = false, val bundles: List<BundleView> = emptyList())
@Serializable data class BundleRecord(val id: String, val name: String, val description: String = "", val active: Boolean = true, val price: Long, val items: List<BundleItem>)
@Serializable data class BundleConfig(val enabled: Boolean, val bundles: List<BundleRecord>)

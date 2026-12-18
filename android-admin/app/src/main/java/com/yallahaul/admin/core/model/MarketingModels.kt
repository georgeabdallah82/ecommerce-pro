package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Marketing (the web admin's Gift cards, Marketing, Push campaigns and Newsletter pages).

@Serializable
data class GiftCard(
    val id: String, val code: String = "", val last4: String = "", val customerId: String? = null, val initialAmount: Long = 0, val balance: Long = 0,
    val currency: String = "USD", val status: String = "ACTIVE", val expiresAt: String? = null, val note: String? = null, val createdAt: String = "",
)
@Serializable data class NewGiftCard(val amount: Long, val note: String? = null, val code: String? = null)
@Serializable data class GiftCardPatch(val id: String, val adjustment: Long? = null, val status: String? = null)

@Serializable data class InfluencerStats(val orders: Int = 0, val delivered: Int = 0, val sales: Long = 0, val waitingSales: Long = 0, val earned: Long = 0, val waiting: Long = 0, val paid: Long = 0, val owed: Long = 0, val overpaid: Long = 0)
@Serializable data class InfluencerOrder(val id: String, val orderNumber: String = "", val status: String = "", val createdAt: String = "", val value: Long = 0, val commission: Long = 0, val currency: String = "USD")
@Serializable data class InfluencerPayout(val id: String, val amount: Long = 0, val note: String? = null, val paidAt: String = "")
@Serializable
data class Influencer(
    val id: String, val name: String = "", val handle: String = "", val phone: String = "", val code: String = "",
    val customerPercent: Double = 0.0, val commissionPercent: Double = 0.0, val isActive: Boolean = true, val notes: String = "",
    val stats: InfluencerStats = InfluencerStats(), val recentOrders: List<InfluencerOrder> = emptyList(), val payouts: List<InfluencerPayout> = emptyList(),
)
@Serializable data class InfluencersResponse(val rows: List<Influencer> = emptyList(), val currency: String = "USD")
@Serializable data class InfluencerBody(val id: String? = null, val name: String, val handle: String = "", val phone: String = "", val code: String? = null, val customerPercent: Double, val commissionPercent: Double, val notes: String = "", val isActive: Boolean? = null)
@Serializable data class PayoutBody(val influencerId: String, val amount: Long, val note: String? = null)

@Serializable data class Occasion(val id: String = "", val name: String = "", val nameAr: String = "", val date: String = "", val orderBy: String = "", val showFrom: String = "", val link: String = "")
@Serializable data class OccasionsBody(val occasions: List<Occasion> = emptyList())

@Serializable data class RewardsConfig(val enabled: Boolean = false, val everyOrders: Int = 5, val percent: Int = 10, val days: Int = 60)
@Serializable data class RewardsResponse(val config: RewardsConfig = RewardsConfig())

@Serializable data class QuantityTier(val quantity: Int = 2, val kind: String = "percent", val value: Double = 0.0)
@Serializable data class QuantityDeal(val id: String, val name: String = "", val active: Boolean = true, val scope: String = "all", val productIds: List<String> = emptyList(), val tiers: List<QuantityTier> = emptyList())
@Serializable data class QuantityDeals(val enabled: Boolean = false, val deals: List<QuantityDeal> = emptyList())

@Serializable data class Subscriber(val email: String, val subscribedAt: String = "", val source: String? = null)
@Serializable data class SubscribersResponse(val subscribers: List<Subscriber> = emptyList())

@Serializable data class PushSettings(val askVisitors: Boolean = true, val subscribers: Int = 0, val configured: Boolean = false)
@Serializable data class AskVisitorsBody(val askVisitors: Boolean)
@Serializable data class PushCampaign(val title: String, val body: String, val url: String? = null)
@Serializable data class PushResult(val sent: Int = 0, val failed: Int = 0)

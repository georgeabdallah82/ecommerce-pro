package com.yallahaul.admin.ui.marketing

import com.yallahaul.admin.core.data.MarketingRepository
import com.yallahaul.admin.core.model.GiftCard
import com.yallahaul.admin.core.model.GiftCardPatch
import com.yallahaul.admin.core.model.InfluencerBody
import com.yallahaul.admin.core.model.InfluencersResponse
import com.yallahaul.admin.core.model.NewGiftCard
import com.yallahaul.admin.core.model.Occasion
import com.yallahaul.admin.core.model.PayoutBody
import com.yallahaul.admin.core.model.PushCampaign
import com.yallahaul.admin.core.model.PushResult
import com.yallahaul.admin.core.model.PushSettings
import com.yallahaul.admin.core.model.QuantityDeals
import com.yallahaul.admin.core.model.RewardsConfig
import com.yallahaul.admin.core.model.Subscriber
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import javax.inject.Inject

@HiltViewModel
class GiftCardsViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<List<GiftCard>>() {
    private val _query = MutableStateFlow("")
    val query: StateFlow<String> = _query.asStateFlow()
    private val _issued = MutableStateFlow<String?>(null)
    /** The code of a card just issued, shown once so it can be shared. */
    val issued: StateFlow<String?> = _issued.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.giftCards(_query.value)
    fun search(text: String) { _query.value = text }
    fun issue(body: NewGiftCard) = act("Gift card issued", onSuccess = { r: kotlinx.serialization.json.JsonObject ->
        _issued.value = (r["giftCard"] as? kotlinx.serialization.json.JsonObject)?.get("code")?.let { (it as? kotlinx.serialization.json.JsonPrimitive)?.content }
    }) { repo.issueGiftCard(body) }
    fun dismissIssued() { _issued.value = null }
    fun copied() = say("Code copied")
    fun adjust(card: GiftCard, delta: Long) = act<Any>("Balance changed") { repo.updateGiftCard(GiftCardPatch(card.id, adjustment = delta)) }
    fun setStatus(card: GiftCard, status: String) = act<Any>(if (status == "DISABLED") "Gift card turned off" else "Gift card turned on") { repo.updateGiftCard(GiftCardPatch(card.id, status = status)) }
}

@HiltViewModel
class InfluencersViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<InfluencersResponse>() {
    init { load() }
    override suspend fun fetch() = repo.influencers()
    fun save(body: InfluencerBody) = act<Any>(if (body.id == null) "Influencer added" else "Saved") { repo.saveInfluencer(body) }
    fun delete(id: String) = act<Any>("Influencer removed") { repo.deleteInfluencer(id) }
    fun payout(body: PayoutBody) = act<Any>("Payment written down") { repo.recordPayout(body) }
}

@HiltViewModel
class OccasionsViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<List<Occasion>>() {
    init { load() }
    override suspend fun fetch() = repo.occasions()
    fun save(list: List<Occasion>, done: String) = act<Any>(done) { repo.saveOccasions(list) }
}

@HiltViewModel
class RewardsViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<RewardsConfig>() {
    init { load() }
    override suspend fun fetch() = repo.rewards()
    fun save(config: RewardsConfig) = act<Any>("Saved") { repo.saveRewards(config) }
}

@HiltViewModel
class QuantityDealsViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<QuantityDeals>() {
    init { load() }
    override suspend fun fetch() = repo.quantityDeals()
    fun save(config: QuantityDeals, done: String) = act<Any>(done) { repo.saveQuantityDeals(config) }
}

@HiltViewModel
class NewsletterViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<List<Subscriber>>() {
    init { load() }
    override suspend fun fetch() = repo.subscribers()
    fun remove(email: String) = act<Any>("Removed from the list") { repo.removeSubscriber(email) }
}

@HiltViewModel
class PushViewModel @Inject constructor(private val repo: MarketingRepository) : LoaderViewModel<PushSettings>() {
    private val _result = MutableStateFlow<PushResult?>(null)
    val result: StateFlow<PushResult?> = _result.asStateFlow()
    init { load() }
    override suspend fun fetch() = repo.pushSettings()
    fun setAsk(on: Boolean) = act<Any>("Saved") { repo.setAskVisitors(on) }
    fun send(body: PushCampaign) = act("", reload = false, onSuccess = { r: PushResult -> _result.value = r }) { repo.sendPush(body) }
    fun dismissResult() { _result.value = null }
}

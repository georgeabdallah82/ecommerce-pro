package com.yallahaul.admin.ui.storesettings

import com.yallahaul.admin.core.data.StoreSettingsRepository
import com.yallahaul.admin.core.model.NewZoneRequest
import com.yallahaul.admin.core.model.ShippingZone
import com.yallahaul.admin.core.model.SystemHealth
import com.yallahaul.admin.core.model.TaxRate
import com.yallahaul.admin.core.model.TaxRateRequest
import com.yallahaul.admin.core.model.ZonePatch
import com.yallahaul.admin.ui.components.LoaderViewModel
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class StoreSettingsViewModel @Inject constructor(private val repo: StoreSettingsRepository) : LoaderViewModel<Map<String, String>>() {
    init { load() }
    override suspend fun fetch() = repo.settings()
    /** Saves only what changed; the server writes, audits and refreshes the store's cached copy. */
    fun save(changed: Map<String, String>, onDone: () -> Unit = {}) {
        if (changed.isEmpty()) { say("Nothing changed"); return }
        act("Saved", onSuccess = { _: Any -> onDone() }) { repo.save(changed) }
    }
}

@HiltViewModel
class ShippingViewModel @Inject constructor(private val repo: StoreSettingsRepository) : LoaderViewModel<List<ShippingZone>>() {
    init { load() }
    override suspend fun fetch() = repo.zones()
    fun add(body: NewZoneRequest) = act<Any>("Delivery zone added") { repo.addZone(body) }
    fun update(body: ZonePatch) = act<Any>("Saved") { repo.updateZone(body) }
    fun delete(id: String) = act<Any>("Delivery zone deleted") { repo.deleteZone(id) }
}

@HiltViewModel
class TaxViewModel @Inject constructor(private val repo: StoreSettingsRepository) : LoaderViewModel<List<TaxRate>>() {
    init { load() }
    override suspend fun fetch() = repo.taxRates()
    fun save(body: TaxRateRequest) = act<Any>(if (body.id == null) "Tax rate added" else "Saved") { repo.saveTaxRate(body) }
    fun delete(id: String) = act<Any>("Tax rate deleted") { repo.deleteTaxRate(id) }
}

@HiltViewModel
class HealthViewModel @Inject constructor(private val repo: StoreSettingsRepository) : LoaderViewModel<SystemHealth>() {
    init { load() }
    override suspend fun fetch() = repo.health()
}

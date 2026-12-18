package com.yallahaul.admin.core.model

import kotlinx.serialization.Serializable

// Store settings (the web admin's Settings, Shipping, Tax and System pages).

@Serializable data class SettingRow(val key: String, val value: String = "")
@Serializable data class SettingsPatch(val settings: Map<String, String>)

@Serializable data class ShippingRate(val id: String, val name: String = "Standard", val price: Long = 0, val freeAbove: Long? = null, val estimatedDays: Int? = null, val isActive: Boolean = true)
@Serializable data class ShippingZone(val id: String, val name: String = "", val countries: String = "*", val regions: String? = null, val isActive: Boolean = true, val rates: List<ShippingRate> = emptyList())
@Serializable data class NewZoneRequest(val name: String, val countries: String, val rateName: String, val price: Long, val freeAbove: Long? = null, val estimatedDays: Int? = null)
@Serializable data class RatePatch(val id: String, val name: String? = null, val price: Long? = null, val freeAbove: Long? = null, val estimatedDays: Int? = null, val isActive: Boolean? = null)
@Serializable data class ZonePatch(val id: String, val name: String? = null, val countries: String? = null, val isActive: Boolean? = null, val rate: RatePatch? = null)

@Serializable data class TaxRate(val id: String, val name: String = "", val countries: String = "*", val rate: Double = 0.0, val isActive: Boolean = true)
@Serializable data class TaxRateRequest(val id: String? = null, val name: String? = null, val countries: String? = null, val rate: Double? = null, val isActive: Boolean? = null)

@Serializable data class HealthCheck(val key: String, val label: String = "", val severity: String = "ok", val message: String = "", val count: Int? = null)
@Serializable data class SystemHealth(val status: String = "ok", val checks: List<HealthCheck> = emptyList(), val generatedAt: String? = null)

package com.yallahaul.admin.screens

import com.yallahaul.admin.FakeVault
import com.yallahaul.admin.core.di.AppModule
import com.yallahaul.admin.core.di.StorageModule
import com.yallahaul.admin.core.network.ApiService
import com.yallahaul.admin.core.network.AuthInterceptor
import com.yallahaul.admin.core.session.TokenVault
import dagger.Module
import dagger.Provides
import dagger.hilt.components.SingletonComponent
import dagger.hilt.testing.TestInstallIn
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import javax.inject.Singleton

/** A stand-in store that answers with responses recorded from the real backend. */
object FakeStore {
    var dashboardFixture = "demo-dashboard"
    val server: MockWebServer by lazy {
        MockWebServer().apply {
            dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.requestUrl!!.encodedPath
                    val name = when {
                        path == "/api/mobile/v1/me" -> "me"
                        path == "/api/mobile/v1/dashboard" -> dashboardFixture
                        path == "/api/admin/orders" && request.method == "GET" -> "orders"
                        path.startsWith("/api/mobile/v1/orders/") -> "order"
                        path == "/api/admin/products" -> "products"
                        path.startsWith("/api/admin/products/") -> "product"
                        path == "/api/admin/collections" && request.method == "GET" && request.requestUrl!!.queryParameter("status") != null -> "collection-list"
                        path == "/api/admin/collections" -> "collections"
                        path == "/api/mobile/v1/inventory" -> "inventory"
                        path == "/api/admin/customers" -> "customers"
                        path.startsWith("/api/admin/customers/") -> "customer"
                        path == "/api/admin/coupons" && request.method == "GET" -> "coupons"
                        path == "/api/mobile/v1/notifications" && request.method == "GET" -> "alerts"
                        path == "/api/mobile/v1/devices" -> "device"
                        path == "/api/admin/analytics" -> "analytics"
                        path == "/api/admin/reports/profit" -> "profit"
                        path == "/api/admin/reports/till" -> "till"
                        path == "/api/mobile/v1/payment-reviews" -> "payment-reviews"
                        path == "/api/admin/users" && request.method == "GET" -> "staff"
                        path == "/api/admin/roles" && request.method == "GET" -> "roles"
                        path == "/api/mobile/v1/staff-catalog" -> "staff-catalog"
                        path == "/api/admin/activity" -> "activity"
                        path == "/api/admin/pos/shifts" && request.method == "GET" -> "pos-shifts"
                        path == "/api/admin/pos/registers" && request.method == "GET" -> "pos-registers"
                        path == "/api/admin/pos/staff" && request.method == "GET" -> "pos-staff"
                        path == "/api/admin/pos/rates" && request.method == "GET" -> "pos-rates"
                        path == "/api/admin/pos/accounts" -> "pos-accounts"
                        path == "/api/admin/settings" && request.method == "GET" -> "settings"
                        path == "/api/admin/shipping" && request.method == "GET" -> "shipping"
                        path == "/api/admin/tax-rates" && request.method == "GET" -> "tax-rates"
                        path == "/api/admin/system/health" -> "system-health"
                        path == "/api/admin/returns" -> "returns"
                        path == "/api/admin/draft-orders" -> "draft-orders"
                        path == "/api/admin/purchase-orders" -> "purchase-orders"
                        path == "/api/admin/inventory/transfers" -> "transfers"
                        path == "/api/admin/suppliers" && request.method == "GET" -> "suppliers"
                        path == "/api/mobile/v1/product-names" -> "product-names"
                        path == "/api/admin/gift-cards" && request.method == "GET" -> "gift-cards"
                        path == "/api/admin/reviews" && request.method == "GET" -> "reviews"
                        path.startsWith("/api/admin/collections/") && request.method == "GET" -> "collection"
                        path == "/api/mobile/v1/bundles" -> "bundles"
                        path == "/api/mobile/v1/navigation" && request.method == "GET" -> "navigation"
                        path == "/api/mobile/v1/deliveries" -> "deliveries"
                        path == "/api/mobile/v1/drivers" -> "drivers"
                        path == "/api/mobile/v1/unfinished-checkouts" -> "unfinished-checkouts"
                        path == "/api/mobile/v1/wholesale" -> "wholesale"
                        path == "/api/admin/blocked-phones" && request.method == "GET" -> "blocked-phones"
                        path == "/api/admin/visitors" -> if (request.requestUrl!!.queryParameter("scope") == "today") "visitors-today" else "visitors-live"
                        path == "/api/mobile/v1/searches" -> "searches"
                        path == "/api/admin/customers/segments" && request.method == "GET" -> "segments"
                        path == "/api/admin/questions" && request.method == "GET" -> "questions"
                        path == "/api/admin/blog-posts" && request.method == "GET" -> "blog-posts"
                        path == "/api/admin/pages" && request.method == "GET" -> "pages"
                        path == "/api/admin/redirects" && request.method == "GET" -> "redirects"
                        path == "/api/admin/media" && request.method == "GET" -> "media"
                        path == "/api/admin/notices" && request.method == "GET" -> "notices"
                        path == "/api/admin/team-chat" && request.method == "GET" -> if (request.requestUrl!!.queryParameter("c") != null) "team-chat-messages" else "team-chat"
                        path == "/api/admin/influencers" && request.method == "GET" -> "influencers"
                        path == "/api/admin/marketing/occasions" && request.method == "GET" -> "occasions"
                        path == "/api/admin/rewards" && request.method == "GET" -> "rewards"
                        path == "/api/admin/quantity-deals" && request.method == "GET" -> "quantity-deals"
                        path == "/api/admin/newsletter" && request.method == "GET" -> "newsletter"
                        path == "/api/admin/marketing/push-settings" && request.method == "GET" -> "push-settings"
                        path == "/api/admin/reports/pos-day" -> "pos-day"
                        path == "/api/admin/pos/history" -> "pos-" + when (request.requestUrl!!.queryParameter("list")) { "invoices" -> "invoices"; "payments" -> "payments"; "returns" -> "returns"; "voids" -> "voids"; else -> "activity" }
                        else -> null
                    }
                    val body = name?.let { javaClass.classLoader!!.getResource("fixtures/$it.json")!!.readText() } ?: "{\"ok\":true}"
                    return MockResponse().setHeader("content-type", "application/json").setBody(body)
                }
            }
            start()
        }
    }
}

@Module
@TestInstallIn(components = [SingletonComponent::class], replaces = [AppModule::class])
object TestNetworkModule {
    @Provides @Singleton fun json(): Json = AppModule.json()
    @Provides @Singleton fun okHttp(auth: AuthInterceptor): OkHttpClient = OkHttpClient.Builder().addInterceptor(auth).build()
    @Provides @Singleton fun api(client: OkHttpClient, json: Json): ApiService = Retrofit.Builder()
        .baseUrl(FakeStore.server.url("/"))
        .client(client)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build().create(ApiService::class.java)
}

@Module
@TestInstallIn(components = [SingletonComponent::class], replaces = [StorageModule::class])
object TestStorageModule {
    @Provides @Singleton fun vault(): TokenVault = FakeVault()
}

package com.yallahaul.admin

import com.yallahaul.admin.core.di.AppModule
import com.yallahaul.admin.core.model.*
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Real answers recorded from the Yalla Haul backend (scripts/mobile-api-e2e.ts against a local copy
 * of the store) must parse into the app's models: this catches any drift between server and app.
 */
class ServerContractTest {
    private val json = AppModule.json()
    private fun <T> load(name: String, serializer: KSerializer<T>): T {
        val text = javaClass.classLoader!!.getResource("fixtures/$name.json")!!.readText()
        return json.decodeFromString(serializer, text)
    }

    @Test fun dashboard() {
        val d = load("dashboard", DashboardResponse.serializer())
        assertEquals(30, d.daily.size)
        assertTrue(d.orders.total >= 2)
        assertTrue(d.revenue.total > 0)
        assertTrue(d.recentOrders.isNotEmpty())
        assertTrue(d.recentOrders.all { it.id.isNotBlank() && it.orderNumber.isNotBlank() })
    }

    @Test fun ordersListAndDetail() {
        val list = load("orders", OrdersPage.serializer())
        assertTrue(list.rows.isNotEmpty())
        assertNotNull(list.counts)
        assertTrue(list.rows.first().items.isNotEmpty())
        val detail = load("order", OrderDetailResponse.serializer())
        assertEquals("Rana Haddad", detail.order.customer.name)
        assertEquals("Beirut", detail.order.shippingAddress["city"])
        assertTrue(detail.actions.canManage)
        assertTrue("CONFIRMED" in detail.actions.nextStatuses)
        assertFalse("REFUNDED" in detail.actions.nextStatuses)
    }

    @Test fun products() {
        val page = load("products", ProductsPage.serializer())
        assertTrue(page.rows.isNotEmpty())
        assertTrue(page.counts.containsKey("ACTIVE"))
        val detail = load("product", ProductDetailResponse.serializer())
        assertTrue(detail.product.sku.isNotBlank())
        assertTrue(detail.product.basePrice > 0)
        load("collections", CollectionsPage.serializer())
    }

    @Test fun inventory() {
        val page = load("inventory", InventoryPage.serializer())
        assertTrue(page.items.isNotEmpty())
        assertTrue(page.items.all { it.state in setOf("in", "low", "out") && it.available == it.quantity - it.reserved })
    }

    @Test fun customersDiscountsAlerts() {
        val customers = load("customers", CustomersPage.serializer())
        assertTrue(customers.rows.isNotEmpty())
        load("customer", CustomerDetailResponse.serializer())
        val coupons = load("coupons", ListSerializer(Coupon.serializer()))
        assertTrue(coupons.isNotEmpty())
        val alerts = load("alerts", AlertsResponse.serializer())
        assertTrue(alerts.items.any { it.kind == "lowStock" })
        val device = load("device", DeviceState.serializer())
        assertTrue(device.registered)
        assertFalse(device.prefs.summary)
        val me = load("me", MeResponse.serializer())
        assertTrue(me.user.can("orders.view"))
        assertEquals("USD", me.store.currency)
    }

    @Test fun reports() {
        val overview = load("analytics", AnalyticsResponse.serializer())
        assertEquals(30, overview.periodDays)
        assertTrue(overview.series.isNotEmpty())
        assertTrue(overview.kpis.orders >= 0)
        val profit = load("profit", ProfitResponse.serializer())
        assertTrue(profit.canEdit)
        assertEquals("Rent", profit.expenseList.first().name)
        assertEquals(2500L, profit.adSpend.first().amount)
        assertTrue(profit.report.byProduct.isNotEmpty())
        assertTrue(profit.report.missing.isNotEmpty())
        val till = load("till", TillResponse.serializer())
        assertTrue(till.report.summary.sales > 0)
        assertTrue(till.report.methods.isNotEmpty())
        val reviews = load("payment-reviews", PaymentReviewsResponse.serializer())
        assertEquals("the gateway only authorized it (AUTHORIZED)", reviews.rows.first().reason)
    }

    @Test fun staffAndAccess() {
        val staff = load("staff", ListSerializer(StaffMember.serializer()))
        assertTrue(staff.size >= 2)
        assertTrue(staff.any { it.role == "SUPER_ADMIN" })
        val roles = load("roles", RolesResponse.serializer())
        assertTrue(roles.roles.all { it.permissions.isNotEmpty() })
        val catalog = load("staff-catalog", StaffCatalog.serializer())
        assertEquals(5, catalog.builtInRoles.size)
        assertTrue(catalog.sections.flatMap { it.areas }.any { area -> area.extra.any { it.permission == "orders.refund" } })
        val activity = load("activity", ActivityPage.serializer())
        assertTrue(activity.rows.isNotEmpty())
        assertTrue(activity.total >= activity.rows.size)
    }

    @Test fun initials() {
        assertEquals("MM", com.yallahaul.admin.core.util.Labels.initials("Maya (manager)"))
        assertEquals("SA", com.yallahaul.admin.core.util.Labels.initials("Store Admin"))
        assertEquals("?", com.yallahaul.admin.core.util.Labels.initials("  "))
    }

    @Test fun activityText() {
        assertEquals("Order: status changed", com.yallahaul.admin.ui.staff.activityTitle("order.status_changed"))
        assertEquals("User: signed out everywhere", com.yallahaul.admin.ui.staff.activityTitle("user.signed_out_everywhere"))
        assertEquals("name: Rent · amount: 30000", com.yallahaul.admin.ui.staff.activityDetail("""{"name":"Rent","amount":30000,"lines":[1]}"""))
        assertEquals(null, com.yallahaul.admin.ui.staff.activityDetail("{}"))
    }

    @Test fun posManagement() {
        assertTrue(load("pos-shifts", PosShiftsResponse.serializer()).shifts.any { it.open })
        assertTrue(load("pos-registers", PosRegistersResponse.serializer()).registers.isNotEmpty())
        val staff = load("pos-staff", PosStaffResponse.serializer())
        assertTrue(staff.staff.isNotEmpty() && staff.shopLimit > 0)
        assertTrue(load("pos-rates", PosRatesResponse.serializer()).current!!.lbpPerUsd > 0)
        val accounts = load("pos-accounts", PosAccountsResponse.serializer())
        assertEquals(accounts.rows.sumOf { it.balance }, accounts.totals.owed)
        val invoices = load("pos-invoices", PosHistory.serializer(PosInvoice.serializer()))
        assertTrue(invoices.rows.first().items.isNotEmpty() && invoices.rows.first().tenders.isNotEmpty())
        assertTrue(load("pos-payments", PosHistory.serializer(PosPayment.serializer())).rows.isNotEmpty())
        assertTrue(load("pos-returns", PosHistory.serializer(PosReturn.serializer())).rows.first().refund.isNotEmpty())
        assertTrue(load("pos-activity", PosHistory.serializer(PosApproval.serializer())).rows.isNotEmpty())
        load("pos-voids", PosHistory.serializer(PosVoid.serializer()))
        val day = load("pos-day", PosDayResponse.serializer()).report
        assertTrue(day.summary.summary.sales > 0 && day.timeline.isNotEmpty())
    }

    @Test fun storeSettings() {
        val saved = load("settings", ListSerializer(SettingRow.serializer())).associate { it.key to it.value }
        val f = com.yallahaul.admin.ui.storesettings.SETTING_SECTIONS.flatMap { it.fields }.associateBy { it.key }
        // A toggle never saved shows its website default; saved values win.
        assertEquals("true", com.yallahaul.admin.ui.storesettings.displayValue(f.getValue("payment.cod"), saved))
        assertEquals("false", com.yallahaul.admin.ui.storesettings.displayValue(f.getValue("payment.bank"), saved))
        assertEquals("false", com.yallahaul.admin.ui.storesettings.displayValue(f.getValue("welcome.enabled"), emptyMap()))
        assertEquals("true", com.yallahaul.admin.ui.storesettings.displayValue(f.getValue("maintenance.enabled"), saved))
        // Cents are shown as an amount and saved as cents; a bad number is refused.
        assertEquals("3.00", com.yallahaul.admin.ui.storesettings.displayValue(f.getValue("profit.deliveryCostPerOrder"), saved))
        assertEquals("250", com.yallahaul.admin.ui.storesettings.storedValue(f.getValue("profit.packagingCostPerOrder"), "2.50"))
        assertEquals("", com.yallahaul.admin.ui.storesettings.storedValue(f.getValue("profit.packagingCostPerOrder"), ""))
        assertEquals(null, com.yallahaul.admin.ui.storesettings.storedValue(f.getValue("checkout.freeShippingThreshold"), "abc"))
        // The app never edits private keys (the server refuses them too).
        assertTrue(f.keys.none { it.startsWith("payment.areeba") || it.startsWith("whatsapp.cloud.accessToken") || it.startsWith("tracking.metaCapiToken") })
        val zones = load("shipping", ListSerializer(ShippingZone.serializer()))
        assertTrue(zones.first().rates.isNotEmpty())
        assertEquals(11.0, load("tax-rates", ListSerializer(TaxRate.serializer())).first().rate, 0.001)
        val health = load("system-health", SystemHealth.serializer())
        assertTrue(health.checks.isNotEmpty())
    }

    @Test fun operations() {
        val returns = load("returns", ListSerializer(ReturnRequestRow.serializer()))
        val requested = returns.first { it.status == "REQUESTED" }
        assertEquals("Essential Starter Kit", requested.order!!.items.first { it.id == requested.items.first().orderItemId }.name)
        assertTrue(returns.any { it.fromTill })
        val drafts = load("draft-orders", ListSerializer(DraftOrder.serializer()))
        assertEquals(drafts.first().subtotal - drafts.first().discountTotal + drafts.first().shippingTotal + drafts.first().taxTotal, drafts.first().grandTotal)
        val pos = load("purchase-orders", ListSerializer(PurchaseOrder.serializer()))
        val names = load("product-names", ProductNames.serializer())
        assertTrue(pos.first().items.all { names.of(it.productId, it.variantId) != "Product removed" })
        assertEquals(pos.first().items.sumOf { it.totalCost }, pos.first().totalCost)
        val transfers = load("transfers", ListSerializer(StockTransfer.serializer()))
        assertTrue(transfers.first().fromLocation != null && transfers.first().toLocation != null)
        val suppliers = load("suppliers", SuppliersBody.serializer()).suppliers
        assertEquals("96170123456", suppliers.first().phone)
        assertEquals("Product removed", ProductNames().of("gone", null))
    }

    @Test fun marketing() {
        val cards = load("gift-cards", ListSerializer(GiftCard.serializer()))
        val birthday = cards.first { it.note == "Birthday gift" }
        assertEquals(5000L, birthday.balance); assertEquals("ACTIVE", birthday.status); assertEquals("1CD5", birthday.last4)
        val inf = load("influencers", InfluencersResponse.serializer())
        assertEquals("NOUR10", inf.rows.first().code); assertEquals(8.0, inf.rows.first().commissionPercent, 0.0)
        assertEquals("2027-03-18", load("occasions", OccasionsBody.serializer()).occasions.first().orderBy)
        assertEquals(RewardsConfig(true, 5, 10, 60), load("rewards", RewardsResponse.serializer()).config)
        val deals = load("quantity-deals", QuantityDeals.serializer())
        assertTrue(deals.enabled); assertEquals(listOf(2, 3), deals.deals.first().tiers.map { it.quantity })
        assertTrue(load("newsletter", SubscribersResponse.serializer()).subscribers.isNotEmpty())
        val push = load("push-settings", PushSettings.serializer())
        assertTrue(push.askVisitors); assertFalse(push.configured)
    }

    @Test fun content() {
        val reviews = load("reviews", ListSerializer(Review.serializer()))
        assertTrue(reviews.all { it.product?.name?.isNotBlank() == true })
        assertEquals("Maya K.", reviews.first { it.id == "rvlocal1" }.who)
        assertEquals(1, reviews.first { it.id == "rvlocal3" }.photos.size)
        val questions = load("questions", QuestionsResponse.serializer())
        assertTrue(questions.enabled); assertEquals("Lara", questions.questions.first { it.id == "pqlocal1" }.name)
        val posts = load("blog-posts", ListSerializer(BlogPost.serializer()))
        assertEquals(listOf("gifts"), posts.first().tags); assertEquals("DRAFT", posts.first().status)
        assertEquals("about-us", load("pages", ListSerializer(StorePage.serializer())).first().handle)
        assertEquals("/old-about", load("redirects", ListSerializer(Redirect.serializer())).first().fromPath)
        val media = load("media", MediaPage.serializer()); assertEquals(media.total, media.rows.size)
        assertTrue(load("notices", TeamNotices.serializer()).notices.first().text.startsWith("Inventory count"))
        val home = load("team-chat", ChatHome.serializer())
        assertTrue(home.me.isOwner); assertEquals("team", home.channels.first().kind); assertTrue(home.staff.isNotEmpty())
        val messages = load("team-chat-messages", ChatMessages.serializer()).messages
        assertTrue(messages.any { it.deleted }); assertTrue(messages.any { it.text.startsWith("Morning team") })
    }

    @Test fun plainTextBodies() {
        val html = com.yallahaul.admin.ui.content.RichText.toHtml("Hello <world> & you\nsecond line\n\nNew paragraph")
        assertEquals("<p>Hello &lt;world&gt; &amp; you<br>second line</p><p>New paragraph</p>", html)
        assertEquals("Hello <world> & you\nsecond line\n\nNew paragraph", com.yallahaul.admin.ui.content.RichText.toText(html))
        assertTrue(com.yallahaul.admin.ui.content.RichText.isPlain(html))
        assertFalse(com.yallahaul.admin.ui.content.RichText.isPlain("<h2>Title</h2><p>x</p>"))
        assertFalse(com.yallahaul.admin.ui.content.RichText.isPlain("<p><a href=\"/x\">link</a></p>"))
    }

    @Test fun lastModules() {
        val sheet = load("deliveries", DeliverySheet.serializer())
        assertTrue(sheet.dayLabel.isNotBlank()); assertTrue(sheet.orders.isNotEmpty() && sheet.orders.all { it.area.isNotBlank() })
        assertTrue(sheet.orders.any { it.driverId != null }); assertTrue(sheet.drivers.isNotEmpty())
        val driver = load("drivers", DriversResponse.serializer()).drivers.first()
        assertEquals(3000L, driver.cashTotal); assertEquals("1008", driver.cash.first().orderNumber)
        val unfinished = load("unfinished-checkouts", UnfinishedCheckouts.serializer())
        val hiba = unfinished.rows.first { it.name == "Hiba" }
        assertTrue(hiba.whatsappUrl!!.startsWith("https://wa.me/96171234567")); assertNotNull(hiba.whatsappAt); assertEquals(2, hiba.lines.size)
        assertTrue(unfinished.rows.any { it.whatsappUrl == null && it.email != null })
        assertEquals(listOf("CONTACTED", "CONTACTED"), load("wholesale", WholesaleList.serializer()).rows.map { it.status })
        assertEquals("Fake orders", load("blocked-phones", BlockedPhones.serializer()).blocked.first().note)
        val live = load("visitors-live", LiveReport.serializer())
        assertEquals(1, live.online); assertEquals("cart", live.visitors.first().stage); assertEquals(4800L, live.visitors.first().cartValue)
        val today = load("visitors-today", TodayReport.serializer())
        assertTrue(today.funnel.isNotEmpty()); assertEquals(24, today.hourly.size)
        val searches = load("searches", SearchReport.serializer()); assertEquals(searches.total, searches.found + searches.noResults)
        val segment = load("segments", ListSerializer(CustomerSegment.serializer())).first()
        assertEquals("Big spenders", segment.name); assertEquals(1, segment._count.members)
    }

    @Test fun catalog() {
        val list = load("collection-list", CollectionList.serializer())
        assertEquals(list.counts.all, list.rows.size); assertTrue(list.rows.any { it.name == "Winter gifts" && it._count.products == 3 })
        val c = load("collection", CollectionDetailResponse.serializer()).collection
        assertEquals("winter-gifts", c.slug); assertEquals(3, c.products.size); assertTrue(c.products.all { it.product.name.isNotBlank() && it.product.basePrice > 0 })
        val bundles = load("bundles", BundlesOverview.serializer())
        val b = bundles.bundles.first()
        assertTrue(bundles.enabled); assertTrue(b.shown); assertEquals(b.fullPrice - b.price, b.saving)
        assertTrue(b.items.any { it.variantId != null && it.name.contains(" — ") })
        assertEquals(b.items.map { BundleItem(it.productId, it.variantId, it.quantity) }, b.toRecord().items)
    }

    @Test fun storeMenu() {
        val nav = load("navigation", NavigationState.serializer())
        assertTrue(nav.draft); assertEquals(3, nav.maxDepth); assertTrue(nav.links.any { it.path == "/shop" })
        val shop = nav.items.first { it.id == "shop" }
        assertEquals("تسوق", shop.labelAr)
        val featured = nav.items.first { it.id == "nav-app-2" }
        assertEquals("shop", featured.parentId); assertEquals("collection", featured.type); assertEquals("Popular", featured.group)
        assertTrue(nav.collections.any { it.id == featured.resourceId })
        assertTrue(nav.problems.single().text.contains("/pages/old"))
    }
}

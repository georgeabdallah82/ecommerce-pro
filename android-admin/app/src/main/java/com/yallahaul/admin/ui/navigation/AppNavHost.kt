package com.yallahaul.admin.ui.navigation

import com.yallahaul.admin.ui.reports.*
import com.yallahaul.admin.ui.staff.*
import com.yallahaul.admin.ui.pos.*
import com.yallahaul.admin.ui.storesettings.*
import com.yallahaul.admin.ui.operations.*
import com.yallahaul.admin.ui.marketing.*
import com.yallahaul.admin.ui.content.*
import com.yallahaul.admin.ui.moreadmin.*
import com.yallahaul.admin.ui.catalog.*
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.ui.alerts.AlertsScreen
import com.yallahaul.admin.ui.customers.CustomerDetailScreen
import com.yallahaul.admin.ui.customers.CustomersScreen
import com.yallahaul.admin.ui.dashboard.DashboardScreen
import com.yallahaul.admin.ui.discounts.DiscountEditorScreen
import com.yallahaul.admin.ui.discounts.DiscountsScreen
import com.yallahaul.admin.ui.inventory.InventoryScreen
import com.yallahaul.admin.ui.more.MoreScreen
import com.yallahaul.admin.ui.orders.OrderDetailScreen
import com.yallahaul.admin.ui.orders.OrdersScreen
import com.yallahaul.admin.ui.products.ProductEditorScreen
import com.yallahaul.admin.ui.products.ProductsScreen
import com.yallahaul.admin.ui.settings.SettingsScreen

object Routes {
    const val DASHBOARD = "dashboard"
    const val ORDERS = "orders"
    const val PRODUCTS = "products"
    const val INVENTORY = "inventory"
    const val MORE = "more"
    const val CUSTOMERS = "customers"
    const val DISCOUNTS = "discounts"
    const val ALERTS = "alerts"
    const val SETTINGS = "settings"
    const val REPORTS = "reports"
    const val REPORT_OVERVIEW = "reports/overview"
    const val REPORT_PROFIT = "reports/profit"
    const val REPORT_SHOP = "reports/shop"
    const val PAYMENT_REVIEWS = "reports/payment-reviews"
    const val STAFF = "staff"
    const val ROLES = "staff-roles"
    const val ACTIVITY = "activity"
    const val POS = "pos"
    const val POS_SESSIONS = "pos/sessions"
    const val POS_DAY = "pos/day"
    const val POS_ACCOUNTS = "pos/accounts"
    const val POS_REGISTERS = "pos/registers"
    const val POS_STAFF = "pos/staff"
    const val POS_RATE = "pos/rate"
    fun posList(kind: String) = "pos/list/$kind"
    const val CATALOG = "catalog"
    const val COLLECTIONS = "catalog/collections"
    fun collection(id: String) = "catalog/collection/$id"
    const val BUNDLES = "catalog/bundles"
    const val DELIVERIES = "operations/deliveries"
    const val DRIVERS = "operations/drivers"
    const val UNFINISHED = "operations/unfinished"
    const val WHOLESALE = "operations/wholesale"
    const val BLOCKED = "operations/blocked"
    const val VISITORS = "reports/visitors"
    const val SEARCHES = "reports/searches"
    const val SEGMENTS = "marketing/segments"
    const val CONTENT = "content"
    const val REVIEWS = "content/reviews"
    const val QUESTIONS = "content/questions"
    const val BLOG = "content/blog"
    const val PAGES = "content/pages"
    const val REDIRECTS = "content/redirects"
    const val NAVIGATION = "content/navigation"
    const val MEDIA = "content/media"
    const val NOTICES = "team/notices"
    const val TEAM_CHAT = "team/chat"
    fun chat(id: String) = "team/chat/$id"
    const val MARKETING = "marketing"
    const val GIFT_CARDS = "marketing/gift-cards"
    const val INFLUENCERS = "marketing/influencers"
    const val QUANTITY_DEALS = "marketing/quantity-deals"
    const val OCCASIONS = "marketing/occasions"
    const val REWARDS = "marketing/rewards"
    const val PUSH = "marketing/push"
    const val NEWSLETTER = "marketing/newsletter"
    const val OPERATIONS = "operations"
    const val RETURNS = "operations/returns"
    const val DRAFTS = "operations/drafts"
    const val PURCHASE_ORDERS = "operations/purchase-orders"
    const val TRANSFERS = "operations/transfers"
    const val SUPPLIERS = "operations/suppliers"
    const val STORE_SETTINGS = "store-settings"
    const val SHIPPING = "store-settings/shipping"
    const val TAX = "store-settings/tax"
    const val HEALTH = "store-settings/health"
    fun settingsSection(id: String) = "store-settings/section/$id"
    fun staff(id: String) = "staff/$id"
    fun role(id: String) = "staff-role/$id"
    fun order(id: String) = "order/$id"
    fun ordersWith(status: String) = "orders-filtered/$status"
    fun inventoryWith(filter: String) = "inventory-filtered/$filter"
    fun product(id: String) = "product/$id"
    fun newProduct() = "product/new"
    fun customer(id: String) = "customer/$id"
    fun discount(id: String) = "discount/$id"

    /** The screen for a path in an alert (the web admin's paths, lib/push.ts on the server). */
    fun fromAlertPath(path: String, user: AppUser): String? {
        val clean = path.substringBefore('?').trimEnd('/')
        val orderId = Regex("^/admin/orders/([A-Za-z0-9_-]{1,64})$").find(clean)?.groupValues?.get(1)
        return when {
            orderId != null && user.can("orders.view") -> order(orderId)
            clean == "/admin/orders" && user.can("orders.view") -> ORDERS
            clean.startsWith("/admin/inventory") && user.can("inventory.view") -> inventoryWith("low")
            clean == "/admin" || clean.isEmpty() -> if (user.can("dashboard.view")) DASHBOARD else ALERTS
            else -> ALERTS
        }
    }
}

@Composable
fun AppNavHost(nav: NavHostController, user: AppUser, padding: PaddingValues, startRoute: String) {
    NavHost(
        navController = nav,
        startDestination = startRoute,
        enterTransition = { fadeIn(tween(220)) + slideInHorizontally(tween(260)) { it / 12 } },
        exitTransition = { fadeOut(tween(180)) },
        popEnterTransition = { fadeIn(tween(220)) },
        popExitTransition = { fadeOut(tween(180)) + slideOutHorizontally(tween(240)) { it / 12 } },
    ) {
        val open: (String) -> Unit = { nav.navigate(it) }
        val back: () -> Unit = { nav.popBackStack() }

        composable(Routes.DASHBOARD) { DashboardScreen(user, padding, open) }
        composable(Routes.ORDERS) { OrdersScreen(padding, open, initialStatus = null, onBack = null) }
        composable("orders-filtered/{status}") { entry -> OrdersScreen(padding, open, initialStatus = entry.arguments?.getString("status"), onBack = back) }
        composable("order/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { OrderDetailScreen(user, back, open) }
        composable(Routes.PRODUCTS) { ProductsScreen(user, padding, open) }
        composable("product/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { ProductEditorScreen(user, back) }
        composable(Routes.INVENTORY) { InventoryScreen(user, padding, initialFilter = null, onBack = null) }
        composable("inventory-filtered/{filter}") { entry -> InventoryScreen(user, padding, initialFilter = entry.arguments?.getString("filter"), onBack = back) }
        composable(Routes.MORE) { MoreScreen(user, padding, open) }
        composable(Routes.CUSTOMERS) { CustomersScreen(back, open) }
        composable("customer/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { CustomerDetailScreen(back, open) }
        composable(Routes.DISCOUNTS) { DiscountsScreen(user, back, open) }
        composable("discount/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { DiscountEditorScreen(back) }
        composable(Routes.ALERTS) { AlertsScreen(user, back, open) }
        composable(Routes.SETTINGS) { SettingsScreen(user, back) }
        composable(Routes.REPORTS) { ReportsHubScreen(user, back, open) }
        composable(Routes.REPORT_OVERVIEW) { OverviewScreen(back) }
        composable(Routes.REPORT_PROFIT) { ProfitScreen(back) }
        composable(Routes.REPORT_SHOP) { ShopSalesScreen(back) }
        composable(Routes.PAYMENT_REVIEWS) { PaymentReviewsScreen(back, open) }
        composable(Routes.STAFF) { StaffListScreen(user, back, open) }
        composable("staff/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { StaffDetailScreen(user, back) }
        composable(Routes.ROLES) { RolesScreen(user, back, open) }
        composable("staff-role/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { RoleEditorScreen(back) }
        composable(Routes.ACTIVITY) { ActivityScreen(back) }
        composable(Routes.POS) { PosHubScreen(user, back, open) }
        composable(Routes.POS_SESSIONS) { PosSessionsScreen(user, back) }
        composable(Routes.POS_DAY) { PosDayScreen(back) }
        composable("pos/list/{kind}", arguments = listOf(navArgument("kind") { type = NavType.StringType })) { PosHistoryScreen(back) }
        composable(Routes.POS_ACCOUNTS) { PosAccountsScreen(back) }
        composable(Routes.POS_REGISTERS) { PosRegistersScreen(user, back) }
        composable(Routes.POS_STAFF) { PosStaffScreen(user, back) }
        composable(Routes.POS_RATE) { PosRateScreen(user, back) }
        composable(Routes.CATALOG) { CatalogHubScreen(user, back, open) }
        composable(Routes.COLLECTIONS) { CollectionsScreen(user, back, { open(Routes.collection(it)) }) }
        composable("catalog/collection/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { CollectionEditorScreen(user, back) }
        composable(Routes.BUNDLES) { BundlesScreen(user, back) }
        composable(Routes.DELIVERIES) { DeliveriesScreen(user, back, { open("order/$it") }) }
        composable(Routes.DRIVERS) { DriversScreen(user, back) }
        composable(Routes.UNFINISHED) { UnfinishedScreen(user, back) }
        composable(Routes.WHOLESALE) { WholesaleScreen(user, back) }
        composable(Routes.BLOCKED) { BlockedScreen(user, back) }
        composable(Routes.VISITORS) { VisitorsScreen(back) }
        composable(Routes.SEARCHES) { SearchesScreen(back) }
        composable(Routes.SEGMENTS) { SegmentsScreen(user, back) }
        composable(Routes.CONTENT) { ContentHubScreen(user, back, open) }
        composable(Routes.REVIEWS) { ReviewsScreen(user, back) }
        composable(Routes.QUESTIONS) { QuestionsScreen(user, back) }
        composable(Routes.BLOG) { BlogScreen(user, back) }
        composable(Routes.PAGES) { PagesScreen(user, back) }
        composable(Routes.REDIRECTS) { RedirectsScreen(user, back) }
        composable(Routes.NAVIGATION) { NavigationScreen(user, back) }
        composable(Routes.MEDIA) { MediaScreen(user, back) }
        composable(Routes.NOTICES) { NoticesScreen(user, back) }
        composable(Routes.TEAM_CHAT) { TeamChatListScreen(back, { open(Routes.chat(it)) }) }
        composable("team/chat/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { TeamChatScreen(back) }
        composable(Routes.MARKETING) { MarketingHubScreen(user, back, open) }
        composable(Routes.GIFT_CARDS) { GiftCardsScreen(user, back) }
        composable(Routes.INFLUENCERS) { InfluencersScreen(user, back) }
        composable(Routes.QUANTITY_DEALS) { QuantityDealsScreen(user, back) }
        composable(Routes.OCCASIONS) { OccasionsScreen(user, back) }
        composable(Routes.REWARDS) { RewardsScreen(user, back) }
        composable(Routes.PUSH) { PushScreen(back) }
        composable(Routes.NEWSLETTER) { NewsletterScreen(user, back) }
        composable(Routes.OPERATIONS) { OperationsHubScreen(user, back, open) }
        composable(Routes.RETURNS) { ReturnsScreen(user, back, open) }
        composable(Routes.DRAFTS) { DraftsScreen(user, back, open) }
        composable(Routes.PURCHASE_ORDERS) { PurchaseOrdersScreen(user, back) }
        composable(Routes.TRANSFERS) { TransfersScreen(user, back) }
        composable(Routes.SUPPLIERS) { SuppliersScreen(user, back) }
        composable(Routes.STORE_SETTINGS) { StoreSettingsHubScreen(user, back, open) }
        composable("store-settings/section/{id}", arguments = listOf(navArgument("id") { type = NavType.StringType })) { entry -> SettingsSectionScreen(user, entry.arguments?.getString("id") ?: "store", back) }
        composable(Routes.SHIPPING) { ShippingScreen(user, back) }
        composable(Routes.TAX) { TaxScreen(user, back) }
        composable(Routes.HEALTH) { HealthScreen(back) }
    }
}

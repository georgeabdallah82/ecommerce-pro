package com.yallahaul.admin.screens

import android.graphics.Bitmap
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ActivityScenario
import com.yallahaul.admin.MainActivity
import com.yallahaul.admin.core.model.MeResponse
import com.yallahaul.admin.core.prefs.AppPreferences
import com.yallahaul.admin.core.session.SessionManager
import com.yallahaul.admin.core.di.AppModule
import dagger.hilt.android.testing.HiltAndroidRule
import dagger.hilt.android.testing.HiltAndroidTest
import dagger.hilt.android.testing.HiltTestApplication
import kotlinx.coroutines.runBlocking
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import javax.inject.Inject

/**
 * Renders the real app (every screen, its view models and the network layer) against the recorded
 * store answers and saves screenshots to build/screenshots, for a design review without a phone.
 * Sized like a Samsung Galaxy S26 (411 x 900 dp).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = HiltTestApplication::class, sdk = [35], qualifiers = "w411dp-h900dp-xxhdpi")
abstract class ScreenshotBase {
    @get:Rule(order = 0) val hilt = HiltAndroidRule(this)
    @get:Rule(order = 1) val compose = createEmptyComposeRule()
    @Inject lateinit var session: SessionManager
    @Inject lateinit var prefs: AppPreferences
    abstract val theme: String

    @Before fun setUp() { hilt.inject() }

    private fun signIn() = runBlocking {
        val me = AppModule.json().decodeFromString(MeResponse.serializer(), javaClass.classLoader!!.getResource("fixtures/me.json")!!.readText())
        prefs.setNotificationsAsked()
        session.signedIn("test-token-not-real-0123456789", null, me.user, me.store)
    }

    private var current: ActivityScenario<MainActivity>? = null

    private fun launch(block: () -> Unit) {
        ActivityScenario.launch(MainActivity::class.java).use { current = it; settle(); block() }
    }

    /** Lets network answers (on background threads) arrive and the UI settle. */
    private fun settle() {
        repeat(12) {
            Thread.sleep(120)
            org.robolectric.shadows.ShadowLooper.idleMainLooper()
            compose.mainClock.advanceTimeBy(250)
        }
    }

    private fun shot(name: String) {
        settle()
        current!!.onActivity { activity ->
            val view = activity.window.decorView
            val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(android.graphics.Canvas(bitmap))
            val dir = File("build/screenshots").apply { mkdirs() }
            File(dir, "$name-$theme.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private fun tap(text: String) {
        // Screens that make several requests need more than one settle before their content is there.
        repeat(8) { if (compose.onAllNodesWithText(text).fetchSemanticsNodes().isEmpty()) settle() }
        compose.waitUntil(5_000) { compose.onAllNodesWithText(text).fetchSemanticsNodes().isNotEmpty() }
        // Rows further down a scrolling screen (the More list keeps growing) are scrolled into view first.
        runCatching { compose.onAllNodesWithText(text).onFirst().performScrollTo() }
        compose.onAllNodesWithText(text).onFirst().performClick(); settle()
    }

    /** A bottom-bar tab: the last node with that label (a screen may use the same word in a heading). */
    private fun tab(route: String) {
        compose.onNodeWithTag("tab-$route").performClick(); settle()
    }

    @Test fun signedOutLogin() {
        launch { shot("01-login") }
    }

    @Test fun mainScreens() {
        signIn()
        launch {
            shot("02-dashboard")
            tab("orders"); shot("03-orders")
            tap("#1014"); shot("04-order-detail")
        }
    }

    @Test fun catalogScreens() {
        signIn()
        launch {
            tab("products"); shot("05-products")
            tab("inventory"); shot("06-stock")
            tab("more"); shot("07-more")
            tap("Discounts"); shot("08-discounts")
        }
    }

    @Test fun peopleAndSettings() {
        signIn()
        launch {
            tab("more"); tap("Customers"); shot("09-customers")
        }
        launch {
            tab("more"); tap("Alerts"); shot("10-alerts")
        }
        launch {
            tab("more"); tap("App settings"); shot("11-settings")
        }
    }

    @Test fun reportScreens() {
        signIn()
        launch { tab("more"); tap("Reports"); shot("13-reports") }
        launch { tab("more"); tap("Reports"); tap("Overview"); shot("14-overview") }
        launch { tab("more"); tap("Reports"); tap("Profit"); shot("15-profit") }
        launch { tab("more"); tap("Reports"); tap("Shop sales"); shot("16-shop-sales") }
        launch { tab("more"); tap("Reports"); tap("Payments to review"); shot("17-payment-reviews") }
    }

    @Test fun staffScreens() {
        signIn()
        launch { tab("more"); tap("Staff & access"); shot("18-staff") }
        launch { tab("more"); tap("Staff & access"); tap("Maya (manager)"); shot("19-staff-member") }
        launch { tab("more"); tap("Staff & access"); tap("Roles and permissions"); shot("20-roles") }
        launch { tab("more"); tap("Staff & access"); tap("Roles and permissions"); compose.onNodeWithTag("create-role").performClick(); shot("21-role-editor") }
        launch { tab("more"); tap("Staff & access"); tap("Activity log"); shot("22-activity") }
    }

    @Test fun posScreens() {
        signIn()
        launch { tab("more"); tap("POS"); shot("23-pos") }
        launch { tab("more"); tap("POS"); tap("End shift"); shot("24-pos-end-shift") }
        launch { tab("more"); tap("POS"); tap("Day report"); shot("25-pos-day") }
        launch { tab("more"); tap("POS"); tap("Sales"); tap("#1974"); shot("26-pos-sales") }
        launch { tab("more"); tap("POS"); tap("On-account customers"); shot("27-pos-accounts") }
        launch { tab("more"); tap("POS"); tap("Employees"); shot("28-pos-employees") }
        launch { tab("more"); tap("POS"); tap("Exchange rate"); shot("29-pos-rate") }
    }

    @Test fun storeSettingsScreens() {
        signIn()
        launch { tab("more"); tap("Store settings"); shot("30-store-settings") }
        launch { tab("more"); tap("Store settings"); tap("Maintenance mode"); shot("31-maintenance") }
        launch { tab("more"); tap("Store settings"); tap("Payment methods"); shot("32-payment-methods") }
        launch { tab("more"); tap("Store settings"); tap("Costs for the profit report"); shot("33-costs") }
        launch { tab("more"); tap("Store settings"); tap("Delivery zones and rates"); shot("34-shipping") }
        launch { tab("more"); tap("Store settings"); tap("Tax rates"); shot("35-tax") }
        launch { tab("more"); tap("Store settings"); tap("System health"); shot("36-health") }
    }

    @Test fun operationsScreens() {
        signIn()
        launch { tab("more"); tap("Operations"); shot("37-operations") }
        launch { tab("more"); tap("Operations"); tap("Returns"); shot("38-returns") }
        launch { tab("more"); tap("Operations"); tap("Draft orders"); shot("39-drafts") }
        launch { tab("more"); tap("Operations"); tap("Purchase orders"); shot("40-purchase-orders") }
        launch { tab("more"); tap("Operations"); tap("Stock transfers"); shot("41-transfers") }
        launch { tab("more"); tap("Operations"); tap("Suppliers"); shot("42-suppliers") }
    }

    @Test fun marketingScreens() {
        signIn()
        launch { tab("more"); tap("Marketing"); shot("43-marketing") }
        launch { tab("more"); tap("Marketing"); tap("Gift cards"); shot("44-gift-cards") }
        launch { tab("more"); tap("Marketing"); tap("Influencers"); shot("45-influencers") }
        launch { tab("more"); tap("Marketing"); tap("Quantity deals"); shot("46-quantity-deals") }
        launch { tab("more"); tap("Marketing"); tap("Occasions"); shot("47-occasions") }
        launch { tab("more"); tap("Marketing"); tap("Loyalty rewards"); shot("48-rewards") }
        launch { tab("more"); tap("Marketing"); tap("Push notifications"); shot("49-push") }
        launch { tab("more"); tap("Marketing"); tap("Newsletter"); shot("50-newsletter") }
    }

    @Test fun contentScreens() {
        signIn()
        launch { tab("more"); tap("Content"); shot("51-content") }
        launch { tab("more"); tap("Content"); tap("Reviews"); shot("52-reviews") }
        launch { tab("more"); tap("Content"); tap("Questions"); shot("53-questions") }
        launch { tab("more"); tap("Content"); tap("Blog"); shot("54-blog") }
        launch { tab("more"); tap("Content"); tap("Pages"); shot("55-pages") }
        launch { tab("more"); tap("Content"); tap("Redirects"); shot("56-redirects") }
        launch { tab("more"); tap("Content"); tap("Files"); shot("57-files") }
    }

    @Test fun teamScreens() {
        signIn()
        launch { tab("more"); tap("Team notices"); shot("58-notices") }
        launch { tab("more"); tap("Team chat"); shot("59-team-chat") }
        launch { tab("more"); tap("Team chat"); tap("Team room"); shot("60-chat-room") }
    }

    @Test fun lastModules() {
        signIn()
        launch { tab("more"); tap("Operations"); tap("Delivery sheet"); shot("61-delivery-sheet") }
        launch { tab("more"); tap("Operations"); tap("Drivers"); shot("62-drivers") }
        launch { tab("more"); tap("Operations"); tap("Unfinished checkouts"); shot("63-unfinished") }
        launch { tab("more"); tap("Operations"); tap("Wholesale inquiries"); shot("64-wholesale") }
        launch { tab("more"); tap("Operations"); tap("Blocked numbers"); shot("65-blocked") }
        launch { tab("more"); tap("Reports"); tap("Live visitors"); shot("66-visitors") }
        launch { tab("more"); tap("Reports"); tap("Searches"); shot("67-searches") }
        launch { tab("more"); tap("Marketing"); tap("Customer segments"); shot("68-segments") }
    }

    @Test fun collectionsAndBundles() {
        signIn()
        launch { tab("more"); tap("Collections & bundles"); tap("Collections"); shot("69-collections") }
        launch { tab("more"); tap("Collections & bundles"); tap("Collections"); tap("Winter gifts"); shot("70-collection-editor") }
        launch { tab("more"); tap("Collections & bundles"); tap("Bundles"); shot("71-bundles") }
    }

    @Test fun storeMenu() {
        signIn()
        launch { tab("more"); tap("Content"); tap("Store menu"); shot("72-store-menu") }
    }

    @Test fun productEditor() {
        signIn()
        launch {
            tab("products"); compose.onNodeWithTag("add-product").performClick(); settle(); shot("12-new-product")
        }
    }
}

@HiltAndroidTest
class LightScreenshots : ScreenshotBase() { override val theme = "light" }

@HiltAndroidTest
@Config(qualifiers = "w411dp-h900dp-night-xxhdpi")
class DarkScreenshots : ScreenshotBase() { override val theme = "dark" }


package com.yallahaul.admin.ui.more

import androidx.core.net.toUri
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Article
import androidx.compose.material.icons.outlined.Campaign
import androidx.compose.material.icons.outlined.CollectionsBookmark
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.Discount
import androidx.compose.material.icons.outlined.Badge
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.outlined.LocalShipping
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.OpenInBrowser
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.yallahaul.admin.BuildConfig
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.util.Labels
import com.yallahaul.admin.ui.components.Avatar
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LocalStore
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.navigation.Routes

@Composable
fun MoreScreen(user: AppUser, padding: PaddingValues, open: (String) -> Unit) {
    val context = LocalContext.current
    val store = LocalStore.current
    Column(Modifier.fillMaxSize().padding(padding)) {
        TopAppBar(title = { Text("More", style = MaterialTheme.typography.headlineSmall) }, colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background))
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ConstrainedColumn {
                SectionCard {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Avatar(user.name.ifBlank { user.email }, size = 52.dp)
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text(user.name, style = MaterialTheme.typography.titleMedium)
                            Text("${Labels.role(user.role)} · ${store.name}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }
            ConstrainedColumn {
                SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                    val entries = buildList {
                        if (user.can("reports.view") || user.can("orders.view")) add(Triple("Reports", Icons.Outlined.Insights, Routes.REPORTS))
                        if (listOf("returns.view", "orders.view", "purchaseOrders.view", "transfers.view", "inventory.view", "abandonedCheckouts.view", "customers.view").any(user::can)) add(Triple("Operations", Icons.Outlined.LocalShipping, Routes.OPERATIONS))
                        if (listOf("reports.view", "pos.approve", "settings.view", "pos.rates", "customers.view").any(user::can)) add(Triple("POS", Icons.Outlined.PointOfSale, Routes.POS))
                        if (user.can("users.view")) add(Triple("Staff & access", Icons.Outlined.Badge, Routes.STAFF))
                        else if (user.can("activity.view")) add(Triple("Activity log", Icons.Outlined.History, Routes.ACTIVITY))
                        if (user.can("customers.view")) add(Triple("Customers", Icons.Outlined.Group, Routes.CUSTOMERS))
                        if (user.can("collections.view") || user.can("products.view")) add(Triple("Collections & bundles", Icons.Outlined.CollectionsBookmark, Routes.CATALOG))
                        if (user.can("coupons.view")) add(Triple("Discounts", Icons.Outlined.Discount, Routes.DISCOUNTS))
                        if (listOf("giftCards.view", "coupons.view", "customers.view", "customerSegments.view").any(user::can)) add(Triple("Marketing", Icons.Outlined.Campaign, Routes.MARKETING))
                        if (listOf("reviews.view", "content.view", "media.view").any(user::can)) add(Triple("Content", Icons.AutoMirrored.Outlined.Article, Routes.CONTENT))
                        if (listOf("settings.view", "shipping.view", "tax.view").any(user::can)) add(Triple("Store settings", Icons.Outlined.Storefront, Routes.STORE_SETTINGS))
                        add(Triple("Team chat", Icons.Outlined.Forum, Routes.TEAM_CHAT))
                        add(Triple("Team notices", Icons.Outlined.Campaign, Routes.NOTICES))
                        add(Triple("Alerts", Icons.Outlined.Notifications, Routes.ALERTS))
                        add(Triple("App settings", Icons.Outlined.Settings, Routes.SETTINGS))
                    }
                    entries.forEachIndexed { index, (label, icon, route) ->
                        if (index > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        Entry(label, icon) { open(route) }
                    }
                }
            }
            ConstrainedColumn {
                SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                    ListRow(
                        "Open the web admin",
                        subtitle = "Everything not in the app yet",
                        leading = { IconBadge(Icons.Outlined.OpenInBrowser, Tone.Neutral) },
                        onClick = { CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(context, (BuildConfig.API_BASE_URL + "/admin").toUri()) },
                    )
                }
            }
        }
    }
}

@Composable
private fun Entry(label: String, icon: ImageVector, onClick: () -> Unit) {
    ListRow(label, leading = { IconBadge(icon, Tone.Brand) }, trailing = { Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = onClick)
}

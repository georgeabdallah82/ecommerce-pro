package com.yallahaul.admin.ui.reports

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.automirrored.outlined.ManageSearch
import androidx.compose.material.icons.outlined.Sensors
import androidx.compose.material.icons.outlined.PointOfSale
import androidx.compose.material.icons.outlined.ReportProblem
import androidx.compose.material.icons.outlined.Savings
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.yallahaul.admin.core.model.AppUser
import com.yallahaul.admin.core.model.PaymentReview
import com.yallahaul.admin.core.model.cents
import com.yallahaul.admin.core.util.Dates
import com.yallahaul.admin.core.util.Labels
import com.yallahaul.admin.core.util.Money
import com.yallahaul.admin.ui.components.AdminScreen
import com.yallahaul.admin.ui.components.AreaChart
import com.yallahaul.admin.ui.components.ChartPoint
import com.yallahaul.admin.ui.components.CollectMessages
import com.yallahaul.admin.ui.components.ConstrainedColumn
import com.yallahaul.admin.ui.components.EmptyView
import com.yallahaul.admin.ui.components.IconBadge
import com.yallahaul.admin.ui.components.LabeledValue
import com.yallahaul.admin.ui.components.ListRow
import com.yallahaul.admin.ui.components.LoadedList
import com.yallahaul.admin.ui.components.LocalStore
import com.yallahaul.admin.ui.components.MetricTile
import com.yallahaul.admin.ui.components.MutedText
import com.yallahaul.admin.ui.components.Pill
import com.yallahaul.admin.ui.components.RangeChoice
import com.yallahaul.admin.ui.components.SectionCard
import com.yallahaul.admin.ui.components.ShareBar
import com.yallahaul.admin.ui.components.TileRow
import com.yallahaul.admin.ui.components.Tone
import com.yallahaul.admin.ui.components.percent
import com.yallahaul.admin.ui.navigation.Routes

// Reports and money: the web admin's Reports pages, on the phone. Read only, except costs and ad spend.

@Composable
fun ReportsHubScreen(user: AppUser, onBack: () -> Unit, open: (String) -> Unit) {
    AdminScreen("Reports", onBack) {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ConstrainedColumn {
                SectionCard(contentPadding = PaddingValues(vertical = 6.dp)) {
                    val entries = buildList {
                        if (user.can("reports.view")) {
                            add(Entry("Overview", "Sales, orders, customers and margin over time", Icons.Outlined.Insights, Routes.REPORT_OVERVIEW))
                            add(Entry("Profit", "What is left after costs, delivery, expenses and ads", Icons.Outlined.Savings, Routes.REPORT_PROFIT))
                            add(Entry("Shop sales", "The counter: cashiers, payment methods, products, hours", Icons.Outlined.PointOfSale, Routes.REPORT_SHOP))
                        }
                        if (user.can("reports.view")) {
                            add(Entry("Live visitors", "Who is on the store now, and today so far", Icons.Outlined.Sensors, Routes.VISITORS))
                            add(Entry("Searches", "What shoppers searched for, and what found nothing", Icons.AutoMirrored.Outlined.ManageSearch, Routes.SEARCHES))
                        }
                        if (user.can("orders.view")) add(Entry("Payments to review", "Card payments the gateway did not fully capture", Icons.Outlined.ReportProblem, Routes.PAYMENT_REVIEWS, Tone.Warning))
                    }
                    entries.forEachIndexed { index, e ->
                        if (index > 0) HorizontalDivider(Modifier.padding(start = 70.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        ListRow(e.title, subtitle = e.subtitle, leading = { IconBadge(e.icon, e.tone) }, trailing = { Icon(Icons.Rounded.ChevronRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }, onClick = { open(e.route) })
                    }
                }
            }
        }
    }
}

private data class Entry(val title: String, val subtitle: String, val icon: androidx.compose.ui.graphics.vector.ImageVector, val route: String, val tone: Tone = Tone.Brand)

// ---------- Overview ----------

@Composable
fun OverviewScreen(onBack: () -> Unit, vm: OverviewViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val days by vm.days.collectAsStateWithLifecycle()
    val currency = LocalStore.current.currency
    AdminScreen("Overview", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            val k = data.kpis
            item { RangeChoice(days, vm::setDays) }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Sales") {
                        var selected by remember { mutableStateOf<Int?>(null) }
                        val point = selected?.let { data.series.getOrNull(it) }
                        Text(Money.format((point?.revenue ?: k.revenue).cents(), currency), style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                        MutedText(point?.let { "${Dates.shortDay(it.date.take(10))} · ${it.orders} orders" } ?: "${k.orders} orders in ${data.periodDays} days")
                        Spacer(Modifier.padding(top = 8.dp))
                        AreaChart(data.series.map { ChartPoint(Dates.shortDay(it.date.take(10)), it.revenue.toFloat(), it.orders.toFloat()) }, onSelect = { selected = it }, description = "Sales over the last ${data.periodDays} days")
                    }
                }
            }
            item {
                ConstrainedColumn {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        TileRow { m -> MetricTile("Revenue", Money.format(k.revenue.cents(), currency, compact = true), m, k.revenueChange); MetricTile("Orders", k.orders.toString(), m, k.ordersChange) }
                        TileRow { m -> MetricTile("Average order", Money.format(k.averageOrderValue.cents(), currency), m, k.averageOrderValueChange); MetricTile("Items sold", k.itemsSold.toString(), m, k.itemsSoldChange) }
                        TileRow { m -> MetricTile("New customers", k.newCustomers.toString(), m, k.newCustomersChange); MetricTile("Returning", percent(k.returningCustomerRate), m, k.returningCustomerRateChange) }
                        TileRow { m -> MetricTile("Gross profit", Money.format(k.grossProfit.cents(), currency, compact = true), m, k.grossProfitChange, caption = "Item prices minus cost, before discounts and returns"); MetricTile("Margin", percent(k.marginPercent), m, k.marginPercentChange) }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Stock and discounts") {
                        LabeledValue("Stock value at cost", Money.format(k.inventoryValue.cents(), currency))
                        LabeledValue("Units in stock", k.inventoryUnits.toString())
                        LabeledValue("Discounts given", Money.format(k.discountGiven.cents(), currency))
                        if (k.salesWithoutCost > 0) LabeledValue("Sales with no cost entered", Money.format(k.salesWithoutCost.cents(), currency))
                    }
                }
            }
            if (data.topProducts.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "Best sellers") {
                        val top = data.topProducts.maxOf { it.sales }.coerceAtLeast(1.0)
                        data.topProducts.take(10).forEach { p ->
                            Column(Modifier.padding(vertical = 6.dp)) {
                                Row { Text(p.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, maxLines = 1); Text(Money.format(p.sales.cents(), currency), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium) }
                                MutedText("${p.quantity} sold")
                                ShareBar((p.sales / top).toFloat(), Modifier.fillMaxWidth().padding(top = 4.dp))
                            }
                        }
                    }
                }
            }
            if (data.lowStock.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "Running low") {
                        data.lowStock.take(10).forEach { s -> LabeledValue(listOfNotNull(s.product, s.variant).joinToString(" · "), "${s.available} left") }
                    }
                }
            }
        }
    }
}

// ---------- Shop sales ----------

@Composable
fun ShopSalesScreen(onBack: () -> Unit, vm: ShopSalesViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val days by vm.days.collectAsStateWithLifecycle()
    AdminScreen("Shop sales", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            val r = data.report
            val c = r.currency
            item { RangeChoice(days, vm::setDays) }
            item {
                ConstrainedColumn {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        TileRow { m -> MetricTile("Net sales", Money.format(r.summary.net.cents(), c, compact = true), m, caption = "${r.summary.sales} sales"); MetricTile("Profit", Money.format(r.summary.profit.cents(), c, compact = true), m, caption = "${percent(r.summary.margin)} margin") }
                        TileRow { m -> MetricTile("Average sale", Money.format(r.summary.average.cents(), c), m, caption = "${r.summary.items} items"); MetricTile("Returns", Money.format(r.summary.refunds.cents(), c), m, caption = "${r.summary.refundCount} returns") }
                    }
                }
            }
            item {
                ConstrainedColumn {
                    SectionCard(title = "Summary") {
                        LabeledValue("Gross", Money.format(r.summary.gross.cents(), c))
                        LabeledValue("Discounts", Money.format(r.summary.discounts.cents(), c))
                        LabeledValue("Returns", Money.format(r.summary.refunds.cents(), c))
                        LabeledValue("Net", Money.format(r.summary.net.cents(), c), emphasize = true)
                        LabeledValue("Product cost", Money.format(r.summary.cost.cents(), c))
                        if (r.summary.costMissingUnits > 0) MutedText("${r.summary.costMissingUnits} units sold have no cost entered, so profit is higher than it really is.")
                        if (r.summary.lbpTaken > 0) LabeledValue("Lebanese pounds taken", "LBP " + String.format(java.util.Locale.US, "%,d", r.summary.lbpTaken.cents()))
                        HorizontalDivider(Modifier.padding(vertical = 8.dp), color = MaterialTheme.colorScheme.outlineVariant)
                        LabeledValue("Shop share of all sales", percent(r.channels.tillShare))
                        LabeledValue("Online in the same days", "${r.channels.online.orders} orders · ${Money.format(r.channels.online.net.cents(), c)}")
                    }
                }
            }
            if (r.methods.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "Paid with") {
                        r.methods.forEach { LabeledValue(methodLabel(it.method), Money.format(it.amount.cents(), c)) }
                        if (r.refundMethods.isNotEmpty()) {
                            Text("Given back as", style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(top = 10.dp))
                            r.refundMethods.forEach { LabeledValue(methodLabel(it.method), Money.format(it.amount.cents(), c)) }
                        }
                    }
                }
            }
            if (r.cashiers.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "By cashier") {
                        r.cashiers.forEach { g -> LabeledValue("${g.name} · ${g.sales} sales", Money.format(g.net.cents(), c)) }
                    }
                }
            }
            if (r.registers.isNotEmpty()) item {
                ConstrainedColumn { SectionCard(title = "By register") { r.registers.forEach { g -> LabeledValue("${g.name} · ${g.sales} sales", Money.format(g.net.cents(), c)) } } }
            }
            if (r.hours.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "Busiest hours") {
                        val top = r.hours.maxOf { it.gross }.coerceAtLeast(1.0)
                        r.hours.sortedByDescending { it.gross }.take(6).forEach { h ->
                            Column(Modifier.padding(vertical = 4.dp)) {
                                Row { Text(String.format(java.util.Locale.US, "%02d:00", h.hour), Modifier.weight(1f)); Text("${h.sales} sales · ${Money.format(h.gross.cents(), c)}") }
                                ShareBar((h.gross / top).toFloat(), Modifier.fillMaxWidth().padding(top = 4.dp))
                            }
                        }
                    }
                }
            }
            if (r.products.isNotEmpty()) item {
                ConstrainedColumn {
                    SectionCard(title = "Products") {
                        r.products.take(15).forEach { p ->
                            Column(Modifier.padding(vertical = 6.dp)) {
                                Row { Text(p.name, Modifier.weight(1f), maxLines = 1); Text(Money.format(p.net.cents(), c), fontWeight = FontWeight.Medium) }
                                MutedText("${p.units} sold" + (if (p.returned > 0) " · ${p.returned} returned" else "") + (p.profit?.let { " · profit ${Money.format(it.cents(), c)}" } ?: " · no cost entered"))
                            }
                        }
                    }
                }
            }
        }
    }
}

fun methodLabel(method: String) = when (method) {
    "CASH" -> "Cash (USD)"
    "CASH_LBP" -> "Cash (LBP)"
    "CARD" -> "Card"
    "TRANSFER", "BANK_TRANSFER" -> "Transfer"
    "STORE_CREDIT" -> "Store credit"
    "GIFT_CARD" -> "Gift card"
    "COINS" -> "Coins"
    "ON_ACCOUNT" -> "On account"
    "EXCHANGE" -> "Exchange"
    else -> Labels.paymentMethod(method)
}

// ---------- Payments to review ----------

@Composable
fun PaymentReviewsScreen(onBack: () -> Unit, open: (String) -> Unit, vm: PaymentReviewsViewModel = hiltViewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    CollectMessages(vm.messages)
    AdminScreen("Payments to review", onBack, onRefresh = vm::load) {
        LoadedList(state, vm::load) { data ->
            item {
                ConstrainedColumn {
                    MutedText("The card gateway answered with something other than a full payment of the order total: only authorized, partly captured, or another amount or currency. These orders were not marked paid and not cancelled. Check each one in the Areeba dashboard, then capture, refund or cancel it.")
                }
            }
            if (data.rows.isEmpty()) item { EmptyView("Nothing to review", "Every card payment matched its order.") }
            items(data.rows, key = { it.id }) { row -> ConstrainedColumn { ReviewRow(row) { open(Routes.order(row.id)) } } }
        }
    }
}

@Composable
private fun ReviewRow(row: PaymentReview, onClick: () -> Unit) {
    SectionCard(contentPadding = PaddingValues(0.dp)) {
        ListRow(
            "Order #${row.orderNumber} · ${Money.format(row.grandTotal, row.currency)}",
            subtitle = "${row.reason.replaceFirstChar { it.uppercase() }} · flagged ${Dates.relative(row.flaggedAt)}",
            trailing = { Pill(Labels.paymentStatus(row.paymentStatus), Tone.Warning) },
            onClick = onClick,
        )
    }
}

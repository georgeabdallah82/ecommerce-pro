package com.yallahaul.admin.ui.storesettings

// The store settings the app edits, with the website's labels and defaults (components/settings-center-pro.tsx). A
// setting that was never saved reads as its default. Secrets (payment provider password, WhatsApp and Meta keys),
// tracking pixels and custom data stay on the website.

sealed class SettingField(val key: String, val label: String, val help: String? = null) {
    class Toggle(key: String, label: String, val defaultOn: Boolean, help: String? = null) : SettingField(key, label, help)
    class Text(key: String, label: String, help: String? = null, val multiline: Boolean = false, val number: Boolean = false, val email: Boolean = false) : SettingField(key, label, help)
    /** Shown as an amount (12.50), stored in cents (1250). */
    class Cents(key: String, label: String, help: String? = null) : SettingField(key, label, help)
    class Choice(key: String, label: String, val options: List<Pair<String, String>>, val default: String) : SettingField(key, label)
}

data class SettingSection(val id: String, val title: String, val subtitle: String, val fields: List<SettingField>, val warning: String? = null)

val SETTING_SECTIONS = listOf(
    SettingSection("maintenance", "Maintenance mode", "Close the store for customers with a page", listOf(
        SettingField.Toggle("maintenance.enabled", "Store closed for customers", defaultOn = false, help = "You and other signed-in staff keep seeing the store."),
        SettingField.Choice("maintenance.mode", "Page type", listOf("maintenance" to "Maintenance", "under_construction" to "Under construction", "coming_soon" to "Coming soon", "updating" to "Updating your experience"), "maintenance"),
        SettingField.Text("maintenance.headline", "Headline", help = "Empty: the wording for the page type"),
        SettingField.Text("maintenance.message", "Message", multiline = true),
        SettingField.Text("maintenance.backBy", "Note (e.g. Back by 6 pm)"),
    ), warning = "Turning this on closes the store for every customer straight away."),
    SettingSection("store", "Store details", "Name, contact and address", listOf(
        SettingField.Text("store.name", "Store name"),
        SettingField.Text("store.tagline", "Tagline"),
        SettingField.Text("contact.email", "Contact email", email = true),
        SettingField.Text("contact.phone", "Contact phone"),
        SettingField.Text("store.address", "Address", multiline = true),
        SettingField.Text("store.timezone", "Time zone (e.g. Asia/Beirut)"),
    )),
    SettingSection("payments", "Payment methods", "What customers can pay with at checkout", listOf(
        SettingField.Toggle("payment.cod", "Cash on delivery", defaultOn = true),
        SettingField.Toggle("payment.card", "Online card", defaultOn = true, help = "The card provider itself is set up on the website."),
        SettingField.Toggle("payment.bank", "Bank transfer, Whish or OMT", defaultOn = true, help = "The account details are set on the website."),
        SettingField.Toggle("payment.wallet", "Store wallet (signed-in customers pay from their balance)", defaultOn = true),
    )),
    SettingSection("checkout", "Delivery and checkout", "Free delivery, guest checkout, gifts", listOf(
        SettingField.Text("checkout.freeShippingThreshold", "Free delivery above (in your currency)", number = true),
        SettingField.Toggle("checkout.guestCheckout", "Guest checkout", defaultOn = true),
        SettingField.Toggle("checkout.giftOption", "Offer the gift option", defaultOn = true),
    )),
    SettingSection("policies", "Policies", "Returns and refunds shown to customers", listOf(
        SettingField.Text("policy.returnDays", "Days to return", number = true),
        SettingField.Text("policy.damageReportHours", "Hours to report damage", number = true),
        SettingField.Text("policy.refundTime", "Refund time (e.g. 3-5 business days)"),
    )),
    SettingSection("costs", "Costs for the profit report", "Delivery and packaging per order", listOf(
        SettingField.Cents("profit.deliveryCostPerOrder", "Delivery cost per order", help = "What you pay the courier for one order"),
        SettingField.Cents("profit.packagingCostPerOrder", "Packaging cost per order"),
    )),
    SettingSection("selling", "Selling tools", "Free gift, welcome popup, invite a friend, product page", listOf(
        SettingField.Toggle("currency.showLbp", "Show prices in LBP too", defaultOn = false),
        SettingField.Toggle("freeGift.enabled", "Give a free gift above an amount", defaultOn = false),
        SettingField.Text("freeGift.threshold", "Free gift on orders over", number = true),
        SettingField.Toggle("welcome.enabled", "Show the welcome popup", defaultOn = false),
        SettingField.Text("welcome.code", "Welcome discount code"),
        SettingField.Toggle("invite.enabled", "Invite a friend", defaultOn = false),
        SettingField.Toggle("product.questions", "Ask a question form on product pages", defaultOn = true),
        SettingField.Toggle("product.whatsappOrder", "Order on WhatsApp button", defaultOn = true),
        SettingField.Text("product.lowStockThreshold", "Show \"only a few left\" at", number = true),
    )),
    SettingSection("notifications", "Notifications", "Order and operational alerts for staff", listOf(
        SettingField.Toggle("notifications.orderEmail", "New orders", defaultOn = true),
        SettingField.Toggle("notifications.lowStock", "Low stock", defaultOn = true),
        SettingField.Toggle("notifications.reviews", "Reviews to moderate", defaultOn = true),
        SettingField.Toggle("notifications.security", "Sign-in alerts (new device, locked account)", defaultOn = true),
        SettingField.Toggle("notifications.orderProblems", "Order problems", defaultOn = true),
        SettingField.Text("notifications.stuckOrderMinutes", "An order is stuck after (minutes)", number = true),
        SettingField.Toggle("notifications.dailySummary", "Morning summary", defaultOn = true),
        SettingField.Toggle("notifications.weeklyReport", "Weekly report by email on Mondays", defaultOn = true),
        SettingField.Text("notifications.summaryEmail", "Send summaries to", email = true),
    )),
    SettingSection("emails", "Customer emails", "Which emails customers get", listOf(
        SettingField.Toggle("email.customerOrder", "Order confirmation", defaultOn = true),
        SettingField.Toggle("email.fulfillment", "Shipped / tracking", defaultOn = true),
        SettingField.Toggle("email.abandonedCheckout", "Abandoned checkout reminder", defaultOn = true),
        SettingField.Toggle("email.giftCard", "Gift card issued", defaultOn = true),
        SettingField.Toggle("email.returnStatus", "Return updates", defaultOn = true),
        SettingField.Toggle("email.orderEdit", "Order edited by staff", defaultOn = true),
        SettingField.Toggle("email.reviewRequest", "Ask for a review 1 day after delivery", defaultOn = true),
        SettingField.Toggle("email.refillReminder", "\"Running low?\" reminders", defaultOn = true),
    )),
)

/** The value a field shows: what is saved, or its default. Cents are shown as an amount. */
fun displayValue(field: SettingField, saved: Map<String, String>): String {
    val raw = saved[field.key]
    return when (field) {
        is SettingField.Toggle -> if (raw == null) field.defaultOn.toString() else (if (field.defaultOn) raw != "false" else raw == "true").toString()
        is SettingField.Choice -> raw?.takeIf { v -> field.options.any { it.first == v } } ?: field.default
        is SettingField.Cents -> raw?.toLongOrNull()?.let { java.math.BigDecimal.valueOf(it).movePointLeft(2).toPlainString() } ?: ""
        else -> raw ?: ""
    }
}

/** What is saved for a value typed in the app; null when it is not valid. */
fun storedValue(field: SettingField, value: String): String? = when (field) {
    is SettingField.Cents -> if (value.isBlank()) "" else com.yallahaul.admin.core.util.Money.parse(value)?.toString()
    is SettingField.Text -> if (field.number && value.isNotBlank() && value.trim().toBigDecimalOrNull()?.takeIf { it.signum() >= 0 } == null) null else value.trim()
    else -> value
}

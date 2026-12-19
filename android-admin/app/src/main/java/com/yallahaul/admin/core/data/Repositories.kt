package com.yallahaul.admin.core.data

import android.content.Context
import android.net.Uri
import android.os.Build
import com.yallahaul.admin.BuildConfig
import com.yallahaul.admin.core.model.*
import com.yallahaul.admin.core.network.ApiResult
import com.yallahaul.admin.core.network.ApiService
import com.yallahaul.admin.core.network.AppError
import com.yallahaul.admin.core.network.apiCall
import com.yallahaul.admin.core.network.map
import com.yallahaul.admin.core.prefs.AppPreferences
import com.yallahaul.admin.core.session.SessionManager
import com.yallahaul.admin.core.session.SignOutReason
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepository @Inject constructor(
    private val api: ApiService,
    private val session: SessionManager,
    private val prefs: AppPreferences,
) {
    sealed interface CodeOutcome {
        data class Done(val backupLeft: Int?) : CodeOutcome
        data class Failed(val error: AppError) : CodeOutcome
    }

    suspend fun login(email: String, password: String): ApiResult<LoginResponse> =
        apiCall { api.login(LoginRequest(email.trim().lowercase(), password)) }

    suspend fun verifyCode(ticket: String, code: String): CodeOutcome {
        val installId = prefs.installId()
        return when (val result = apiCall { api.verifyCode(CodeRequest(ticket, code.trim(), installId)) }) {
            is ApiResult.Failure -> CodeOutcome.Failed(result.error)
            is ApiResult.Success -> {
                val data = result.data
                session.signedIn(data.token, data.expiresAt, data.user, com.yallahaul.admin.core.model.StoreInfo())
                prefs.setRememberedEmail(data.user.email)
                refreshAccount()
                CodeOutcome.Done(data.backupLeft)
            }
        }
    }

    /** Reloads who is signed in, their permissions and the store's basics. */
    suspend fun refreshAccount(): ApiResult<MeResponse> {
        val result = apiCall { api.me() }
        if (result is ApiResult.Success) session.updateAccount(result.data.user, result.data.store)
        return result
    }

    suspend fun signOut(everywhere: Boolean = false): ApiResult<OkResponse> {
        val result = apiCall { api.logout(LogoutRequest(prefs.installId(), everywhere)) }
        if (everywhere && result is ApiResult.Failure) return result
        prefs.clearAccountData()
        session.clear(SignOutReason.Manual)
        return result
    }
}

@Singleton
class DashboardRepository @Inject constructor(private val api: ApiService) {
    suspend fun load(range: Int) = apiCall { api.dashboard(range) }
}

@Singleton
class OrdersRepository @Inject constructor(private val api: ApiService, private val session: SessionManager) {
    /** Password or 2-step code; on success the confirmation is kept for the next few minutes. */
    suspend fun confirmIdentity(secret: String, isCode: Boolean): ApiResult<Unit> {
        val body = if (isCode) ConfirmRequest(code = secret.trim()) else ConfirmRequest(password = secret)
        return apiCall { api.confirmIdentity(body) }.map { response ->
            response.token?.let { session.confirmed(it, response.seconds) }
            Unit
        }
    }

    suspend fun list(status: String?, query: String?, page: Int) = apiCall { api.orders(status, query?.takeIf { it.isNotBlank() }, page) }
    suspend fun detail(id: String) = apiCall { api.order(id) }
    suspend fun setStatus(id: String, status: String, tracking: Tracking? = null) = apiCall {
        api.updateOrder(OrderPatch(id = id, status = status, trackingNumber = tracking?.number, trackingCompany = tracking?.company, trackingUrl = tracking?.url))
    }
    suspend fun markPaid(id: String) = apiCall { api.updateOrder(OrderPatch(id = id, paymentStatus = "PAID")) }
    suspend fun addNote(id: String, note: String) = apiCall { api.updateOrder(OrderPatch(id = id, addNote = note)) }
    suspend fun updateTracking(id: String, number: String) = apiCall { api.updateOrder(OrderPatch(id = id, trackingNumber = number)) }

    data class Tracking(val number: String?, val company: String?, val url: String?)
}

@Singleton
class ProductsRepository @Inject constructor(
    private val api: ApiService,
    @ApplicationContext private val context: Context,
) {
    suspend fun list(status: String, query: String?, page: Int) = apiCall { api.products(query?.takeIf { it.isNotBlank() }, status, page) }
    suspend fun detail(id: String) = apiCall { api.product(id) }
    suspend fun collections() = apiCall { api.collections() }
    suspend fun create(draft: ProductDraft) = apiCall { api.createProduct(ProductPayloads.create(draft)) }
    suspend fun update(id: String, draft: ProductDraft, original: ProductDetail) = apiCall { api.updateProduct(id, ProductPayloads.update(draft, original)) }
    suspend fun setStatus(id: String, status: String) = apiCall { api.updateProduct(id, ProductPayloads.status(status)) }

    /** Uploads a photo from the gallery to the store's media library (the same as the web editor) and returns its address. */
    suspend fun uploadImage(uri: Uri, alt: String, prefix: String = "product"): ApiResult<MediaAsset> {
        val bytes = withContext(Dispatchers.IO) {
            runCatching { context.contentResolver.openInputStream(uri)?.use { it.readBytes() } }.getOrNull()
        } ?: return ApiResult.Failure(AppError(AppError.Kind.Validation, "That photo couldn't be read."))
        if (bytes.size > 5 * 1024 * 1024) return ApiResult.Failure(AppError(AppError.Kind.Validation, "Photos can be 5 MB at most. Choose a smaller one."))
        val type = context.contentResolver.getType(uri) ?: "image/jpeg"
        val name = "$prefix-${System.currentTimeMillis()}.${type.substringAfter('/').substringBefore(';').ifBlank { "jpg" }}"
        val part = MultipartBody.Part.createFormData("file", name, bytes.toRequestBody(type.toMediaType()))
        return apiCall { api.uploadImage(part, alt.ifBlank { name }.toRequestBody("text/plain".toMediaType())).asset }
    }
}

@Singleton
class InventoryRepository @Inject constructor(private val api: ApiService) {
    suspend fun list(filter: String, query: String?, page: Int) = apiCall { api.inventory(query?.takeIf { it.isNotBlank() }, filter, page) }
    suspend fun adjust(id: String, delta: Int, reason: String, damage: Boolean, threshold: Int?) = apiCall {
        api.adjustInventory(InventoryAdjust(id = id, delta = delta, reason = reason, movementType = if (damage) "DAMAGE" else "ADJUSTMENT", lowStockThreshold = threshold))
    }
}

@Singleton
class CustomersRepository @Inject constructor(private val api: ApiService) {
    suspend fun list(query: String?, page: Int) = apiCall { api.customers(query?.takeIf { it.isNotBlank() }, page) }
    suspend fun detail(id: String) = apiCall { api.customer(id) }
}

@Singleton
class DiscountsRepository @Inject constructor(private val api: ApiService) {
    suspend fun list() = apiCall { api.coupons() }
    suspend fun create(draft: CouponDraft) = apiCall { api.createCoupon(CouponPayloads.create(draft)) }
    suspend fun update(original: Coupon, draft: CouponDraft) = apiCall { api.updateCoupon(CouponPayloads.update(original, draft)) }
    suspend fun setActive(id: String, active: Boolean) = apiCall { api.updateCoupon(CouponPayloads.toggle(id, active)) }
    suspend fun delete(id: String) = apiCall { api.deleteCoupon(id) }
}

@Singleton
class AlertsRepository @Inject constructor(private val api: ApiService, private val prefs: AppPreferences) {
    suspend fun list() = apiCall { api.alerts() }
    suspend fun since(iso: String?) = apiCall { api.alerts(since = iso, limit = 20) }
    suspend fun markRead(ids: List<String>) = apiCall { api.markAlerts(AlertsMark(ids = ids)) }
    suspend fun markAllRead() = apiCall { api.markAlerts(AlertsMark(all = true)) }
    suspend fun clearAll() = apiCall { api.markAlerts(AlertsMark(clear = true)) }
    suspend fun device() = apiCall { api.device(prefs.installId()) }
    suspend fun register(fcmToken: String?, alertPrefs: AlertPrefs? = null) = apiCall {
        api.registerDevice(DeviceRegistration(prefs.installId(), fcmToken, alertPrefs, BuildConfig.VERSION_NAME, "${Build.MANUFACTURER} ${Build.MODEL}".take(80)))
    }
    suspend fun savePrefs(alertPrefs: AlertPrefs) = apiCall { api.registerDevice(DeviceRegistration(prefs.installId(), prefs = alertPrefs)) }
    suspend fun test() = apiCall { api.testAlert() }
}

@Singleton
class ProfileRepository @Inject constructor(private val api: ApiService) {
    suspend fun load() = apiCall { api.profile() }
    suspend fun rename(name: String) = apiCall { api.updateName(NameUpdate(name.trim())) }
}

@Singleton
class ReportsRepository @Inject constructor(private val api: ApiService) {
    suspend fun overview(days: Int) = apiCall { api.analytics(days) }
    suspend fun profit(days: Int) = apiCall { api.profit(days) }
    suspend fun shopSales(days: Int) = apiCall { api.tillReport(days) }
    suspend fun paymentReviews() = apiCall { api.paymentReviews() }
    suspend fun addExpense(body: ExpenseRequest) = apiCall { api.addExpense(body) }
    suspend fun endExpense(id: String, endsOn: String?) = apiCall { api.endExpense(ExpenseEndRequest(id, endsOn)) }
    suspend fun deleteExpense(id: String) = apiCall { api.deleteExpense(id) }
    suspend fun addAdSpend(body: AdSpendRequest) = apiCall { api.addAdSpend(body) }
    suspend fun deleteAdSpend(id: String) = apiCall { api.deleteAdSpend(id) }
}

/** "Confirm it's you" (app/api/admin/reauth): kept in memory for a few minutes and sent with the next requests. */
@Singleton
class IdentityRepository @Inject constructor(private val api: ApiService, private val session: SessionManager) {
    suspend fun confirm(secret: String, isCode: Boolean): ApiResult<Unit> {
        val body = if (isCode) ConfirmRequest(code = secret.trim()) else ConfirmRequest(password = secret)
        return apiCall { api.confirmIdentity(body) }.map { response -> response.token?.let { session.confirmed(it, response.seconds) }; Unit }
    }
}

@Singleton
class StaffRepository @Inject constructor(private val api: ApiService) {
    suspend fun list() = apiCall { api.staff() }
    suspend fun roles() = apiCall { api.roles() }
    suspend fun catalog() = apiCall { api.staffCatalog() }
    suspend fun add(body: NewStaffRequest) = apiCall { api.addStaff(body) }
    suspend fun update(body: StaffPatch) = apiCall { api.updateStaff(body) }
    suspend fun remove(id: String) = apiCall { api.removeStaff(id) }
    suspend fun signOutEverywhere(id: String) = apiCall { api.signOutStaff(IdRequest(id)) }
    suspend fun saveRole(body: RoleRequest) = apiCall { if (body.id == null) api.addRole(body) else api.updateRole(body) }
    suspend fun deleteRole(id: String) = apiCall { api.deleteRole(id) }
    suspend fun activity(skip: Int, query: String?) = apiCall { api.activity(skip, 50, query?.takeIf { it.isNotBlank() }) }
}

@Singleton
class PosAdminRepository @Inject constructor(private val api: ApiService) {
    suspend fun shifts() = apiCall { api.posShifts() }
    suspend fun closeShift(body: CloseShiftRequest) = apiCall { api.closePosShift(body) }
    suspend fun registers() = apiCall { api.posRegisters() }
    suspend fun addRegister(name: String) = apiCall { api.addPosRegister(RegisterRequest(name = name)) }
    suspend fun updateRegister(body: RegisterRequest) = apiCall { api.updatePosRegister(body) }
    suspend fun staff() = apiCall { api.posStaff() }
    suspend fun saveStaff(body: PosStaffRequest) = apiCall { api.savePosStaff(body) }
    suspend fun rates() = apiCall { api.posRates() }
    suspend fun setRate(body: PosRateRequest) = apiCall { api.setPosRate(body) }
    suspend fun accounts() = apiCall { api.posAccounts() }
    suspend fun day(date: String) = apiCall { api.posDay(date) }
    suspend fun invoices(from: String, to: String, q: String?) = apiCall { api.posInvoices(from, to, q?.takeIf { it.isNotBlank() }) }
    suspend fun payments(from: String, to: String, q: String?) = apiCall { api.posPayments(from, to, q?.takeIf { it.isNotBlank() }) }
    suspend fun returns(from: String, to: String, q: String?) = apiCall { api.posReturns(from, to, q?.takeIf { it.isNotBlank() }) }
    suspend fun approvals(from: String, to: String, q: String?) = apiCall { api.posApprovals(from, to, q?.takeIf { it.isNotBlank() }) }
    suspend fun voids(from: String, to: String, q: String?) = apiCall { api.posVoids(from, to, q?.takeIf { it.isNotBlank() }) }
}

@Singleton
class StoreSettingsRepository @Inject constructor(private val api: ApiService) {
    suspend fun settings() = apiCall { api.storeSettings().associate { it.key to it.value } }
    suspend fun save(changed: Map<String, String>) = apiCall { api.saveStoreSettings(SettingsPatch(changed)) }
    suspend fun zones() = apiCall { api.shippingZones() }
    suspend fun addZone(body: NewZoneRequest) = apiCall { api.addShippingZone(body) }
    suspend fun updateZone(body: ZonePatch) = apiCall { api.updateShippingZone(body) }
    suspend fun deleteZone(id: String) = apiCall { api.deleteShippingZone(IdRequest(id)) }
    suspend fun taxRates() = apiCall { api.taxRates() }
    suspend fun saveTaxRate(body: TaxRateRequest) = apiCall { if (body.id == null) api.addTaxRate(body) else api.updateTaxRate(body) }
    suspend fun deleteTaxRate(id: String) = apiCall { api.deleteTaxRate(IdRequest(id)) }
    suspend fun health() = apiCall { api.systemHealth() }
}

@Singleton
class OperationsRepository @Inject constructor(private val api: ApiService) {
    suspend fun returns(status: String?) = apiCall { api.returns(status) }
    suspend fun returnAction(id: String, body: ReturnAction) = apiCall { api.returnAction(id, body) }
    suspend fun drafts() = apiCall { api.draftOrders() }
    suspend fun completeDraft(id: String) = apiCall { api.completeDraft(id) }
    suspend fun sendInvoice(id: String) = apiCall { api.sendDraftInvoice(id) }
    suspend fun cancelDraft(id: String) = apiCall { api.cancelDraft(id) }
    /** Purchase orders with the names of what is on them. */
    suspend fun purchaseOrders() = apiCall { val rows = api.purchaseOrders(); rows to names(rows.flatMap { po -> po.items.flatMap { listOfNotNull(it.productId, it.variantId) } }) }
    suspend fun updatePurchaseOrder(id: String, body: PurchaseOrderPatch) = apiCall { api.updatePurchaseOrder(id, body) }
    suspend fun transfers() = apiCall { val rows = api.transfers(); rows to names(rows.flatMap { t -> t.items.flatMap { listOfNotNull(it.productId, it.variantId) } }) }
    suspend fun updateTransfer(id: String, status: String) = apiCall { api.updateTransfer(id, StatusPatch(status)) }
    suspend fun suppliers() = apiCall { api.suppliers().suppliers }
    suspend fun saveSuppliers(list: List<Supplier>) = apiCall { api.saveSuppliers(SuppliersBody(list)).suppliers }
    private suspend fun names(ids: List<String>): ProductNames = if (ids.isEmpty()) ProductNames() else api.productNames(ids.distinct().take(300).joinToString(","))
}

@Singleton
class MarketingRepository @Inject constructor(private val api: ApiService) {
    suspend fun giftCards(q: String?) = apiCall { api.giftCards(q?.takeIf { it.isNotBlank() }) }
    suspend fun issueGiftCard(body: NewGiftCard) = apiCall { api.issueGiftCard(body) }
    suspend fun updateGiftCard(body: GiftCardPatch) = apiCall { api.updateGiftCard(body) }
    suspend fun influencers() = apiCall { api.influencers() }
    suspend fun saveInfluencer(body: InfluencerBody) = apiCall { if (body.id == null) api.addInfluencer(body) else api.updateInfluencer(body) }
    suspend fun deleteInfluencer(id: String) = apiCall { api.deleteInfluencer(id) }
    suspend fun recordPayout(body: PayoutBody) = apiCall { api.recordPayout(body) }
    suspend fun occasions() = apiCall { api.occasions().occasions }
    suspend fun saveOccasions(list: List<Occasion>) = apiCall { api.saveOccasions(OccasionsBody(list)).occasions }
    suspend fun rewards() = apiCall { api.rewards().config }
    suspend fun saveRewards(config: RewardsConfig) = apiCall { api.saveRewards(config) }
    suspend fun quantityDeals() = apiCall { api.quantityDeals() }
    suspend fun saveQuantityDeals(config: QuantityDeals) = apiCall { api.saveQuantityDeals(config) }
    suspend fun subscribers() = apiCall { api.newsletter().subscribers }
    suspend fun removeSubscriber(email: String) = apiCall { api.removeSubscriber(email) }
    suspend fun pushSettings() = apiCall { api.pushSettings() }
    suspend fun setAskVisitors(on: Boolean) = apiCall { api.savePushSettings(AskVisitorsBody(on)) }
    suspend fun sendPush(body: PushCampaign) = apiCall { api.sendPushCampaign(body) }
}

@Singleton
class ContentRepository @Inject constructor(private val api: ApiService) {
    suspend fun reviews() = apiCall { api.reviews() }
    suspend fun updateReview(body: ReviewPatch) = apiCall { api.updateReview(body) }
    suspend fun questions() = apiCall { api.questions() }
    suspend fun updateQuestion(body: QuestionPatch) = apiCall { api.updateQuestion(body) }
    suspend fun deleteQuestion(id: String) = apiCall { api.deleteQuestion(id) }
    suspend fun blogPosts() = apiCall { api.blogPosts() }
    suspend fun saveBlogPost(body: ContentBody) = apiCall { if (body.id == null) api.createBlogPost(body) else api.updateBlogPost(body) }
    suspend fun deleteBlogPost(id: String) = apiCall { api.deleteBlogPost(IdRequest(id)) }
    suspend fun pages() = apiCall { api.pages() }
    suspend fun savePage(body: ContentBody) = apiCall { if (body.id == null) api.createPage(body) else api.updatePage(body) }
    suspend fun deletePage(id: String) = apiCall { api.deletePage(IdRequest(id)) }
    suspend fun redirects() = apiCall { api.redirects() }
    suspend fun saveRedirect(body: RedirectBody) = apiCall { if (body.id == null) api.createRedirect(body) else api.updateRedirect(body) }
    suspend fun deleteRedirect(id: String) = apiCall { api.deleteRedirect(IdRequest(id)) }
    suspend fun media(q: String?, skip: Int) = apiCall { api.media(q?.takeIf { it.isNotBlank() }, skip) }
    suspend fun mediaUsage(id: String) = apiCall { api.mediaUsage(id).usedIn }
    suspend fun deleteMedia(id: String) = apiCall { api.deleteMedia(id) }
    suspend fun notices() = apiCall { api.notices().notices }
    suspend fun postNotice(body: NewNotice) = apiCall { api.postNotice(body) }
    suspend fun removeNotice(id: String) = apiCall { api.removeNotice(IdRequest(id)) }
    suspend fun chatHome() = apiCall { api.chatHome() }
    suspend fun chatMessages(channelId: String) = apiCall { api.chatMessages(channelId).messages }
    suspend fun chatAction(body: ChatAction) = apiCall { api.chatAction(body) }
    suspend fun navigation() = apiCall { api.navigation() }
    suspend fun saveNavigation(items: List<MenuItem>) = apiCall { api.saveNavigation(MenuBody(items)) }
    suspend fun publishTheme() = apiCall { api.publishTheme() }
}

@Singleton
class MoreAdminRepository @Inject constructor(private val api: ApiService) {
    suspend fun deliveries() = apiCall { api.deliveries() }
    suspend fun assign(orderIds: List<String>, driverId: String?) = apiCall { api.assignDriver(AssignBody(orderIds, driverId)) }
    suspend fun drivers() = apiCall { api.drivers().drivers }
    suspend fun saveDriver(body: DriverBody) = apiCall { if (body.id == null) api.addDriver(body) else api.updateDriver(body) }
    suspend fun deleteDriver(id: String) = apiCall { api.deleteDriver(id) }
    suspend fun settle(driver: Driver) = apiCall { api.settleDriver(SettleBody(driver.id, driver.cash.map { it.id })) }
    suspend fun unfinished() = apiCall { api.unfinishedCheckouts() }
    suspend fun checkoutAction(id: String, action: String) = apiCall { api.checkoutAction(CheckoutAction(id, action)) }
    suspend fun checkoutEmail(id: String) = apiCall { api.checkoutEmail(IdRequest(id)) }
    suspend fun wholesale() = apiCall { api.wholesale().rows }
    suspend fun setWholesaleStatus(id: String, status: String) = apiCall { api.setWholesaleStatus(id, StatusBody(status)) }
    suspend fun deleteWholesale(id: String) = apiCall { api.deleteWholesale(id) }
    suspend fun blocked() = apiCall { api.blockedPhones().blocked }
    suspend fun block(phone: String, note: String?) = apiCall { api.blockPhone(BlockBody(phone, note)) }
    suspend fun unblock(phone: String) = apiCall { api.blockPhone(BlockBody(phone, unblock = true)) }
    suspend fun live() = apiCall { api.liveVisitors() }
    suspend fun today() = apiCall { api.todayVisitors() }
    suspend fun searches(days: Int) = apiCall { api.searches(days) }
    suspend fun segments() = apiCall { api.segments() }
    suspend fun recompute(id: String) = apiCall { api.recomputeSegment(id) }
}

@Singleton
class CatalogRepository @Inject constructor(private val api: ApiService) {
    suspend fun collections(status: String, q: String?) = apiCall { api.collectionList(status, q?.takeIf { it.isNotBlank() }) }
    suspend fun collection(id: String) = apiCall { api.collection(id).collection }
    suspend fun createCollection(name: String, description: String?) = apiCall { api.createCollection(NewCollection(name, description)).collection }
    suspend fun saveCollection(id: String, patch: CollectionPatch) = apiCall { api.updateCollection(id, patch) }
    suspend fun deleteCollection(id: String) = apiCall { api.deleteCollection(id) }
    suspend fun bulk(ids: List<String>, action: String) = apiCall { api.collectionBulk(CollectionBulk(ids = ids, bulkAction = action)) }
    suspend fun bundles() = apiCall { api.bundles() }
    suspend fun saveBundles(config: BundleConfig) = apiCall { api.saveBundles(config) }
}

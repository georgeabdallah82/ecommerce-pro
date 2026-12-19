package com.yallahaul.admin.core.network

import com.yallahaul.admin.core.model.*
import kotlinx.serialization.json.JsonObject
import okhttp3.MultipartBody
import okhttp3.RequestBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.HTTP
import retrofit2.http.Header
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query

/**
 * The Yalla Haul backend, as the app uses it. App-only endpoints live under /api/mobile/v1; every
 * change goes through the same /api/admin endpoints the web admin uses, so stock, refunds, emails,
 * WhatsApp messages, webhooks and the activity log behave exactly as they do on the website.
 */
interface ApiService {
    // Sign-in (app/api/mobile/v1/auth)
    @POST("api/mobile/v1/auth/login") suspend fun login(@Body body: LoginRequest): LoginResponse
    @POST("api/mobile/v1/auth/code") suspend fun verifyCode(@Body body: CodeRequest): CodeResponse
    @POST("api/mobile/v1/auth/logout") suspend fun logout(@Body body: LogoutRequest): OkResponse
    @GET("api/mobile/v1/me") suspend fun me(): MeResponse
    /** Confirms it is the signed-in person before a refund; the answer's token goes in the X-Reauth header. */
    @POST("api/admin/reauth") suspend fun confirmIdentity(@Body body: ConfirmRequest): ConfirmResponse

    // Dashboard
    @GET("api/mobile/v1/dashboard") suspend fun dashboard(@Query("range") range: Int): DashboardResponse

    // Orders
    @GET("api/admin/orders") suspend fun orders(
        @Query("status") status: String?,
        @Query("q") query: String?,
        @Query("page") page: Int,
        @Query("limit") limit: Int = 30,
        @Query("counts") counts: Int = 1,
    ): OrdersPage
    @GET("api/mobile/v1/orders/{id}") suspend fun order(@Path("id") id: String): OrderDetailResponse
    @PATCH("api/admin/orders") suspend fun updateOrder(@Body body: OrderPatch): OrderPatchResponse

    // Reports and money (the web admin's Reports pages)
    @GET("api/admin/analytics") suspend fun analytics(@Query("days") days: Int): AnalyticsResponse
    @GET("api/admin/reports/profit") suspend fun profit(@Query("days") days: Int): ProfitResponse
    @GET("api/admin/reports/till") suspend fun tillReport(@Query("days") days: Int): TillResponse
    @GET("api/mobile/v1/payment-reviews") suspend fun paymentReviews(): PaymentReviewsResponse
    @POST("api/admin/reports/expenses") suspend fun addExpense(@Body body: ExpenseRequest): JsonObject
    @PATCH("api/admin/reports/expenses") suspend fun endExpense(@Body body: ExpenseEndRequest): JsonObject
    @DELETE("api/admin/reports/expenses") suspend fun deleteExpense(@Query("id") id: String): JsonObject
    @POST("api/admin/reports/ad-spend") suspend fun addAdSpend(@Body body: AdSpendRequest): JsonObject
    @DELETE("api/admin/reports/ad-spend") suspend fun deleteAdSpend(@Query("id") id: String): JsonObject

    // Staff & access (the web admin's Users & roles)
    @GET("api/admin/users") suspend fun staff(): List<StaffMember>
    @POST("api/admin/users") suspend fun addStaff(@Body body: NewStaffRequest): StaffResponse
    @PATCH("api/admin/users") suspend fun updateStaff(@Body body: StaffPatch): StaffResponse
    @DELETE("api/admin/users") suspend fun removeStaff(@Query("id") id: String): JsonObject
    @POST("api/admin/users/sign-out") suspend fun signOutStaff(@Body body: IdRequest): JsonObject
    @GET("api/admin/roles") suspend fun roles(): RolesResponse
    @POST("api/admin/roles") suspend fun addRole(@Body body: RoleRequest): JsonObject
    @PATCH("api/admin/roles") suspend fun updateRole(@Body body: RoleRequest): JsonObject
    @DELETE("api/admin/roles") suspend fun deleteRole(@Query("id") id: String): JsonObject
    @GET("api/mobile/v1/staff-catalog") suspend fun staffCatalog(): StaffCatalog
    @GET("api/admin/activity") suspend fun activity(@Query("skip") skip: Int, @Query("take") take: Int, @Query("q") query: String?): ActivityPage

    // POS management (the web admin's POS pages)
    @GET("api/admin/pos/shifts") suspend fun posShifts(): PosShiftsResponse
    @POST("api/admin/pos/shifts") suspend fun closePosShift(@Body body: CloseShiftRequest): CloseShiftResponse
    @GET("api/admin/pos/registers") suspend fun posRegisters(): PosRegistersResponse
    @POST("api/admin/pos/registers") suspend fun addPosRegister(@Body body: RegisterRequest): JsonObject
    @PATCH("api/admin/pos/registers") suspend fun updatePosRegister(@Body body: RegisterRequest): JsonObject
    @GET("api/admin/pos/staff") suspend fun posStaff(): PosStaffResponse
    @POST("api/admin/pos/staff") suspend fun savePosStaff(@Body body: PosStaffRequest): PosStaffResponse
    @GET("api/admin/pos/rates") suspend fun posRates(): PosRatesResponse
    @POST("api/admin/pos/rates") suspend fun setPosRate(@Body body: PosRateRequest): JsonObject
    @GET("api/admin/pos/accounts") suspend fun posAccounts(): PosAccountsResponse
    @GET("api/admin/reports/pos-day") suspend fun posDay(@Query("date") date: String): PosDayResponse
    @GET("api/admin/pos/history?list=invoices") suspend fun posInvoices(@Query("from") from: String, @Query("to") to: String, @Query("q") q: String?): PosHistory<PosInvoice>
    @GET("api/admin/pos/history?list=payments") suspend fun posPayments(@Query("from") from: String, @Query("to") to: String, @Query("q") q: String?): PosHistory<PosPayment>
    @GET("api/admin/pos/history?list=returns") suspend fun posReturns(@Query("from") from: String, @Query("to") to: String, @Query("q") q: String?): PosHistory<PosReturn>
    @GET("api/admin/pos/history?list=activity") suspend fun posApprovals(@Query("from") from: String, @Query("to") to: String, @Query("q") q: String?): PosHistory<PosApproval>
    @GET("api/admin/pos/history?list=voids") suspend fun posVoids(@Query("from") from: String, @Query("to") to: String, @Query("q") q: String?): PosHistory<PosVoid>

    // Store settings (the web admin's Settings, Shipping, Tax and System pages)
    @GET("api/admin/settings") suspend fun storeSettings(): List<SettingRow>
    @PATCH("api/admin/settings") suspend fun saveStoreSettings(@Body body: SettingsPatch): JsonObject
    @GET("api/admin/shipping") suspend fun shippingZones(): List<ShippingZone>
    @POST("api/admin/shipping") suspend fun addShippingZone(@Body body: NewZoneRequest): JsonObject
    @PATCH("api/admin/shipping") suspend fun updateShippingZone(@Body body: ZonePatch): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/shipping", hasBody = true) suspend fun deleteShippingZone(@Body body: IdRequest): JsonObject
    @GET("api/admin/tax-rates") suspend fun taxRates(): List<TaxRate>
    @POST("api/admin/tax-rates") suspend fun addTaxRate(@Body body: TaxRateRequest): JsonObject
    @PATCH("api/admin/tax-rates") suspend fun updateTaxRate(@Body body: TaxRateRequest): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/tax-rates", hasBody = true) suspend fun deleteTaxRate(@Body body: IdRequest): JsonObject
    @GET("api/admin/system/health") suspend fun systemHealth(): SystemHealth

    // Operations (the web admin's Returns, Draft orders, Purchase orders, Transfers, Suppliers)
    @GET("api/admin/returns") suspend fun returns(@Query("status") status: String?): List<ReturnRequestRow>
    @PATCH("api/admin/returns/{id}") suspend fun returnAction(@Path("id") id: String, @Body body: ReturnAction): JsonObject
    @GET("api/admin/draft-orders") suspend fun draftOrders(): List<DraftOrder>
    @POST("api/admin/draft-orders/{id}") suspend fun completeDraft(@Path("id") id: String): CompletedDraft
    @POST("api/admin/draft-orders/{id}/send-invoice") suspend fun sendDraftInvoice(@Path("id") id: String): JsonObject
    @DELETE("api/admin/draft-orders/{id}") suspend fun cancelDraft(@Path("id") id: String): JsonObject
    @GET("api/admin/purchase-orders") suspend fun purchaseOrders(): List<PurchaseOrder>
    @PATCH("api/admin/purchase-orders/{id}") suspend fun updatePurchaseOrder(@Path("id") id: String, @Body body: PurchaseOrderPatch): JsonObject
    @GET("api/admin/inventory/transfers") suspend fun transfers(): List<StockTransfer>
    @PATCH("api/admin/inventory/transfers/{id}") suspend fun updateTransfer(@Path("id") id: String, @Body body: StatusPatch): JsonObject
    @GET("api/admin/suppliers") suspend fun suppliers(): SuppliersBody
    @PUT("api/admin/suppliers") suspend fun saveSuppliers(@Body body: SuppliersBody): SuppliersBody
    @GET("api/mobile/v1/product-names") suspend fun productNames(@Query("ids") ids: String): ProductNames

    // Marketing (the web admin's Gift cards, Marketing, Push campaigns, Newsletter)
    @GET("api/admin/gift-cards") suspend fun giftCards(@Query("q") q: String?): List<GiftCard>
    @POST("api/admin/gift-cards") suspend fun issueGiftCard(@Body body: NewGiftCard): JsonObject
    @PATCH("api/admin/gift-cards") suspend fun updateGiftCard(@Body body: GiftCardPatch): JsonObject
    @GET("api/admin/influencers") suspend fun influencers(): InfluencersResponse
    @POST("api/admin/influencers") suspend fun addInfluencer(@Body body: InfluencerBody): JsonObject
    @PATCH("api/admin/influencers") suspend fun updateInfluencer(@Body body: InfluencerBody): JsonObject
    @DELETE("api/admin/influencers") suspend fun deleteInfluencer(@Query("id") id: String): JsonObject
    @POST("api/admin/influencers/payouts") suspend fun recordPayout(@Body body: PayoutBody): JsonObject
    @GET("api/admin/marketing/occasions") suspend fun occasions(): OccasionsBody
    @PUT("api/admin/marketing/occasions") suspend fun saveOccasions(@Body body: OccasionsBody): OccasionsBody
    @GET("api/admin/rewards") suspend fun rewards(): RewardsResponse
    @PUT("api/admin/rewards") suspend fun saveRewards(@Body body: RewardsConfig): JsonObject
    @GET("api/admin/quantity-deals") suspend fun quantityDeals(): QuantityDeals
    @PUT("api/admin/quantity-deals") suspend fun saveQuantityDeals(@Body body: QuantityDeals): QuantityDeals
    @GET("api/admin/newsletter") suspend fun newsletter(): SubscribersResponse
    @DELETE("api/admin/newsletter") suspend fun removeSubscriber(@Query("email") email: String): JsonObject
    @GET("api/admin/marketing/push-settings") suspend fun pushSettings(): PushSettings
    @POST("api/admin/marketing/push-settings") suspend fun savePushSettings(@Body body: AskVisitorsBody): JsonObject
    @POST("api/admin/marketing/push-campaign") suspend fun sendPushCampaign(@Body body: PushCampaign): PushResult

    // Content and community (Reviews, Questions, Blog, Pages, Redirects, Files, Team notices, Team chat)
    @GET("api/admin/reviews") suspend fun reviews(): List<Review>
    @PATCH("api/admin/reviews") suspend fun updateReview(@Body body: ReviewPatch): JsonObject
    @GET("api/admin/questions") suspend fun questions(): QuestionsResponse
    @PATCH("api/admin/questions") suspend fun updateQuestion(@Body body: QuestionPatch): JsonObject
    @DELETE("api/admin/questions") suspend fun deleteQuestion(@Query("id") id: String): JsonObject
    @GET("api/admin/blog-posts") suspend fun blogPosts(): List<BlogPost>
    @POST("api/admin/blog-posts") suspend fun createBlogPost(@Body body: ContentBody): JsonObject
    @PATCH("api/admin/blog-posts") suspend fun updateBlogPost(@Body body: ContentBody): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/blog-posts", hasBody = true) suspend fun deleteBlogPost(@Body body: IdRequest): JsonObject
    @GET("api/admin/pages") suspend fun pages(): List<StorePage>
    @POST("api/admin/pages") suspend fun createPage(@Body body: ContentBody): JsonObject
    @PATCH("api/admin/pages") suspend fun updatePage(@Body body: ContentBody): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/pages", hasBody = true) suspend fun deletePage(@Body body: IdRequest): JsonObject
    @GET("api/admin/redirects") suspend fun redirects(): List<Redirect>
    @POST("api/admin/redirects") suspend fun createRedirect(@Body body: RedirectBody): JsonObject
    @PATCH("api/admin/redirects") suspend fun updateRedirect(@Body body: RedirectBody): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/redirects", hasBody = true) suspend fun deleteRedirect(@Body body: IdRequest): JsonObject
    @GET("api/admin/media") suspend fun media(@Query("q") q: String?, @Query("skip") skip: Int, @Query("take") take: Int = 48): MediaPage
    @GET("api/admin/media/{id}") suspend fun mediaUsage(@Path("id") id: String): MediaUsage
    @DELETE("api/admin/media/{id}") suspend fun deleteMedia(@Path("id") id: String): JsonObject
    @GET("api/admin/notices") suspend fun notices(): TeamNotices
    @POST("api/admin/notices") suspend fun postNotice(@Body body: NewNotice): JsonObject
    @HTTP(method = "DELETE", path = "api/admin/notices", hasBody = true) suspend fun removeNotice(@Body body: IdRequest): JsonObject
    @GET("api/admin/team-chat") suspend fun chatHome(): ChatHome
    @GET("api/admin/team-chat") suspend fun chatMessages(@Query("c") channelId: String, @Query("before") before: String? = null): ChatMessages
    @POST("api/admin/team-chat") suspend fun chatAction(@Body body: ChatAction): ChatSent

    // Deliveries, drivers, unfinished checkouts, wholesale, blocked numbers, visitors, searches, segments
    @GET("api/mobile/v1/deliveries") suspend fun deliveries(): DeliverySheet
    @POST("api/admin/drivers/assign") suspend fun assignDriver(@Body body: AssignBody): AssignResult
    @GET("api/mobile/v1/drivers") suspend fun drivers(): DriversResponse
    @POST("api/admin/drivers") suspend fun addDriver(@Body body: DriverBody): JsonObject
    @PATCH("api/admin/drivers") suspend fun updateDriver(@Body body: DriverBody): JsonObject
    @DELETE("api/admin/drivers") suspend fun deleteDriver(@Query("id") id: String): JsonObject
    @POST("api/admin/drivers/settle") suspend fun settleDriver(@Body body: SettleBody): SettleResult
    @GET("api/mobile/v1/unfinished-checkouts") suspend fun unfinishedCheckouts(): UnfinishedCheckouts
    @PATCH("api/admin/abandoned-checkouts") suspend fun checkoutAction(@Body body: CheckoutAction): JsonObject
    @POST("api/admin/abandoned-checkouts/send-email") suspend fun checkoutEmail(@Body body: IdRequest): JsonObject
    @GET("api/mobile/v1/wholesale") suspend fun wholesale(): WholesaleList
    @PATCH("api/admin/wholesale/{id}") suspend fun setWholesaleStatus(@Path("id") id: String, @Body body: StatusBody): JsonObject
    @DELETE("api/admin/wholesale/{id}") suspend fun deleteWholesale(@Path("id") id: String): JsonObject
    @GET("api/admin/blocked-phones") suspend fun blockedPhones(): BlockedPhones
    @POST("api/admin/blocked-phones") suspend fun blockPhone(@Body body: BlockBody): BlockedPhones
    @GET("api/admin/visitors") suspend fun liveVisitors(@Query("scope") scope: String = "live"): LiveReport
    @GET("api/admin/visitors") suspend fun todayVisitors(@Query("scope") scope: String = "today"): TodayReport
    @GET("api/mobile/v1/searches") suspend fun searches(@Query("days") days: Int): SearchReport
    @GET("api/admin/customers/segments") suspend fun segments(): List<CustomerSegment>
    @POST("api/admin/customers/segments/{id}/recompute") suspend fun recomputeSegment(@Path("id") id: String): RecomputeResult

    // Store menu
    @GET("api/mobile/v1/navigation") suspend fun navigation(): NavigationState
    @PUT("api/mobile/v1/navigation") suspend fun saveNavigation(@Body body: MenuBody): NavigationState
    @POST("api/admin/theme/publish") suspend fun publishTheme(): JsonObject

    // Collections and bundles
    @GET("api/admin/collections") suspend fun collectionList(@Query("status") status: String, @Query("q") q: String?, @Query("take") take: Int = 200): CollectionList
    @GET("api/admin/collections/{id}") suspend fun collection(@Path("id") id: String): CollectionDetailResponse
    @POST("api/admin/collections") suspend fun createCollection(@Body body: NewCollection): CollectionCreated
    @PATCH("api/admin/collections/{id}") suspend fun updateCollection(@Path("id") id: String, @Body body: CollectionPatch): JsonObject
    @DELETE("api/admin/collections/{id}") suspend fun deleteCollection(@Path("id") id: String): JsonObject
    @POST("api/admin/collections") suspend fun collectionBulk(@Body body: CollectionBulk): JsonObject
    @GET("api/mobile/v1/bundles") suspend fun bundles(): BundlesOverview
    @PUT("api/admin/bundles") suspend fun saveBundles(@Body body: BundleConfig): JsonObject

    // Products
    @GET("api/admin/products") suspend fun products(
        @Query("q") query: String?,
        @Query("status") status: String,
        @Query("page") page: Int,
        @Query("pageSize") pageSize: Int = 24,
        @Query("sort") sort: String = "updated_desc",
    ): ProductsPage
    @GET("api/admin/products/{id}") suspend fun product(@Path("id") id: String): ProductDetailResponse
    @POST("api/admin/products") suspend fun createProduct(@Body body: JsonObject): ProductSaveResponse
    @PATCH("api/admin/products/{id}") suspend fun updateProduct(@Path("id") id: String, @Body body: JsonObject): JsonObject
    @GET("api/admin/collections") suspend fun collections(@Query("take") take: Int = 200): CollectionsPage
    @Multipart @POST("api/admin/media/upload") suspend fun uploadImage(
        @Part file: MultipartBody.Part,
        @Part("alt") alt: RequestBody,
    ): MediaUploadResponse

    // Inventory
    @GET("api/mobile/v1/inventory") suspend fun inventory(
        @Query("q") query: String?,
        @Query("filter") filter: String,
        @Query("page") page: Int,
        @Query("pageSize") pageSize: Int = 30,
    ): InventoryPage
    @PATCH("api/admin/inventory") suspend fun adjustInventory(@Body body: InventoryAdjust): JsonObject

    // Customers
    @GET("api/admin/customers") suspend fun customers(
        @Query("q") query: String?,
        @Query("page") page: Int,
        @Query("pageSize") pageSize: Int = 25,
    ): CustomersPage
    @GET("api/admin/customers/{id}") suspend fun customer(@Path("id") id: String): CustomerDetailResponse

    // Discounts
    @GET("api/admin/coupons") suspend fun coupons(): List<Coupon>
    @POST("api/admin/coupons") suspend fun createCoupon(@Body body: JsonObject): CouponResponse
    @PATCH("api/admin/coupons") suspend fun updateCoupon(@Body body: JsonObject): CouponResponse
    @DELETE("api/admin/coupons") suspend fun deleteCoupon(@Query("id") id: String): OkResponse

    // Alerts and this phone
    @GET("api/mobile/v1/notifications") suspend fun alerts(@Query("since") since: String? = null, @Query("limit") limit: Int = 50): AlertsResponse
    @POST("api/mobile/v1/notifications") suspend fun markAlerts(@Body body: AlertsMark): OkResponse
    @GET("api/mobile/v1/devices") suspend fun device(@Header("X-Install-Id") installId: String): DeviceState
    @PUT("api/mobile/v1/devices") suspend fun registerDevice(@Body body: DeviceRegistration): DeviceState
    @POST("api/mobile/v1/devices") suspend fun testAlert(@Body body: TestAlertRequest = TestAlertRequest()): TestAlertResponse
    @HTTP(method = "DELETE", path = "api/mobile/v1/devices") suspend fun unregisterDevice(@Header("X-Install-Id") installId: String): OkResponse

    // My profile
    @GET("api/admin/profile") suspend fun profile(): ProfileResponse
    @PATCH("api/admin/profile") suspend fun updateName(@Body body: NameUpdate): ProfileResponse
}

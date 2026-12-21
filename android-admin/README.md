# Yalla Haul Admin — Android app

A native Android app for running the Yalla Haul store from a phone. It talks to the **same
backend, database, products, customers and orders** as the website: every change goes through
the existing `/api/admin/*` endpoints, so stock, refunds, customer emails, WhatsApp messages,
webhooks and the activity log behave exactly as they do in the web admin.

![Light mode](docs/screens-light.png)
![Dark mode](docs/screens-dark.png)

## Features

| Module | What you can do |
|---|---|
| Dashboard | Sales for 7/30/90 days with a touch-to-read chart and orders-per-day bars, change vs the previous period, today vs yesterday, all-time sales and average order, orders by status (donut + shortcuts), payment screenshots and reviews waiting, low stock, best sellers, recent orders |
| Orders | Search (number, name, phone, city), status filters with counts, endless list, risk flags. Order page: next step button (confirm → prepare → out for delivery with tracking → delivered), cancel (a paid order refunds after "Confirm it's you": 2-step code or password), mark as paid, items and totals, customer with call/WhatsApp/email, delivery address with map, tracking, payment transactions and transfer screenshots, timeline, staff notes |
| Products | Search, Active/Draft/Archived tabs with counts, stock badges, activate/hide with confirmation, create and edit: photos (gallery upload), name, descriptions, price/compare-at/cost with margin, SKU/barcode, visibility, featured, collections, brand/type/vendor, tags, stock tracking. Options/variants, SEO and formatted descriptions stay on the website and are never overwritten by the app |
| Stock | Units / running low / sold out summary, search by name/SKU/barcode, filters, adjust sheet (+/−, quick adds, exact count, reason, low-stock threshold, recent movements). Can't go below stock reserved for open orders |
| Customers | Search, spend and order counts, profile with contact buttons, addresses and order history |
| Discounts | List with live status, on/off switch, create/edit/delete (percent, amount, free delivery, automatic, minimum, usage limit, first order, once per customer, start/end dates). Product- or collection-scoped, buy-X-get-Y and flash sales keep their scope when edited |
| Reports | Overview (sales chart, revenue, orders, average order, items, new and returning customers, gross profit and margin with change vs before, stock value, best sellers, running low); Profit (collected and if-all-paid profit, estimate notes, sales, costs, by product; add, stop or remove running costs and add or remove ad spend for people who manage settings); Shop sales (net, profit, payment methods, cashiers, registers, busiest hours, products); Payments to review (card payments the gateway did not fully capture). 7, 30, 90 days or a year |
| Staff & access | Staff list with role, last sign-in and warnings (disabled, no 2-step); add staff; edit name, email, phone; change role (built-in or custom, after "Confirm it's you"); block or restore access; set a new password; sign out everywhere; turn off 2-step for someone who lost their phone; remove (after "Confirm it's you"). Roles: the five built-in roles, your own roles with the website's permission list (See / Change / extras), copy a built-in role, create, edit, delete. Activity log with search. The server's rules apply: only the owner manages the owner; nobody disables, demotes or removes themselves |
| POS | Open registers now, and ending a shift a cashier left open (count the drawer, say why; the difference is recorded). Sessions with expected vs counted. Day report (sales, profit, returns, voids, payment methods, cashiers, shifts, approvals, rate changes, the day in order). Sales with items and tenders, payments, returns, voids and manager approvals over 7/30/90 days or a year, with search. On-account customers with debt aging. Registers (add, rename, retire). Employees (own discount limit, allowed registers). LBP exchange rate (history, set a new one) |
| Operations | Returns (approve, decline with a reason, receive with item condition and restock, refund after "Confirm it's you"); draft orders (send the pay-by-card invoice, make it an order, cancel); purchase orders (mark ordered, receive in full or in part, cancel; stock goes up at the receiving location); stock transfers (ship, receive, cancel); suppliers (add, edit, remove, WhatsApp number checked). New drafts, purchase orders and transfers are made on the website |
| Collections & bundles | Collections (search, shown/hidden, make one, show or hide, duplicate; edit the name, description, picture from the gallery, Google title and description, add products, put them in order, take them out, delete) and bundles (turn bundles on or off; add or edit a bundle with 2 to 6 products, their option and quantity, and its price; see whether the store shows it and why not) |
| Deliveries | Delivery sheet (orders still to deliver by area, what to collect, call or open the map, give one or several orders to a driver or take them off); drivers (add, edit, send their link, make a new link, turn off/on, remove; what they carry and the cash they still hold, "Cash received"); unfinished checkouts (the same WhatsApp reminder as the website, reminder email, take off the list); wholesale inquiries (call, email, set where it stands, delete); blocked numbers (block, unblock) |
| Marketing | Gift cards (issue, copy the code, change the balance, turn off/on); influencers (add, edit, pause, write down a payment; sales, commission owed and overpaid); quantity deals on all products (add, turn on/off, remove); occasions with an order-by date; loyalty rewards settings; push notifications (ask visitors on/off, send to customers after a confirmation); newsletter sign-ups (remove). Discount codes stay under Discounts; deals on chosen products, Invite a friend and Win-back are on the website |
| Content | Reviews (show, hide, feature, remove a customer photo); product questions (answer, show or hide on the product page, delete); blog posts and pages (write in plain text, publish, unpublish, edit, delete; a body with website formatting keeps it and is edited on the website); redirects (add, edit, remove); the store menu (top-level items and their dropdowns up to three levels: add, edit the name and Arabic name, link to a collection, a store page or an address, reorder, delete; links show in each dropdown in list order, and a link that already has a small picture shows it and can change it (new pictures are added on the website); Save makes a draft and Publish puts it on the store, with a warning when design changes from the website's theme editor would go live too); Files (add photos from the gallery, see where a file is used before deleting it). The theme and policies are on the website |
| Insights | Live visitors (who is on the store now, refreshed every 15 s, and today so far: visitors, orders, how far they got, most seen pages, sources, devices); searches (7/30/90 days, what found nothing); customer segments (the conditions in words, the count, update the count; segments are made on the website) |
| Team | Team chat (the team room and direct messages; new messages show every few seconds while a chat is open; delete your own messages, mute a chat); team notices (read; post with how long to keep it and an optional phone alert; remove) |
| Store settings | Maintenance mode (close or reopen the store, page type, wording; asks before closing), store details, payment methods on/off, delivery and checkout, policies, costs per order for the profit report, selling tools, staff notifications, customer emails; delivery zones and rates; tax rates; system health. Only changed values are saved. Payment provider keys, WhatsApp and Meta keys, tracking pixels, the theme and custom data stay on the website |
| Alerts | New orders, cancellations, payment screenshots, low stock, reviews/questions/chat, security, morning summary; 30-day history; per-kind switches |
| App settings | Account, alert settings + test alert, light/dark/system theme, app lock (fingerprint/face/screen lock), hide content in recents, sign out, sign out everywhere |

Sold-out products stay visible in the shop with a "Sold out" label (the store's existing rule);
the app never hides a product because its stock reached zero.

## Install on the Samsung Galaxy S26

1. Copy `yallahaul-admin-1.2.0-release.apk` to the phone (or download it from wherever you keep it).
2. Open it from **My Files**. Android asks to allow installing from that app: **Settings → Allow from
   this source**, go back, tap **Install**.
3. Open **Yalla Haul Admin**, sign in with your admin email and password, then the 6-digit code
   from your authenticator app (the same as the website). Staff who never set up 2-step login must
   do it once on the website (`/admin/login`) first.
4. Allow notifications when asked.

Requirements: Android 8.0+ (the S26 runs Android 16). The phone needs internet access to the store.

## Sign-in and security

* Same rules as the web admin: staff only, password + 2-step code, shared attempt limits and lockout,
  sign-in from a new phone alerts the owner, sessions last one 12-hour shift, "sign out everywhere"
  ends every session (phones and browsers).
* The session token is encrypted with a key in the Android Keystore, never backed up, and only sent
  to the store's address. Nothing secret is built into the APK.
* HTTPS only. Destructive actions (cancel, mark paid, hide product, delete discount, sign out
  everywhere…) ask for confirmation. Lock-screen notifications hide order details.

## Push notifications (Firebase) — needs your setup

Without Firebase the app still works: it checks the alert history every 15 minutes. For instant
alerts:

1. In the [Firebase console](https://console.firebase.google.com) create a project and add an
   Android app with package `com.yallahaul.admin` (add `com.yallahaul.admin.debug` too for debug builds).
2. Download `google-services.json` into `android-admin/app/` (it is git-ignored) and rebuild.
3. Project settings → Service accounts → **Generate new private key**. Store the whole JSON as a
   Cloudflare Worker secret (never in git):
   ```bash
   npx wrangler secret put FCM_SERVICE_ACCOUNT_JSON   # paste the JSON
   ```
4. Open the app → Settings → Notifications: it shows "Instant alerts"; tap **Send a test**.

The store-wide switches in the web admin (Settings › Notifications) still decide what is sent.

## Build

Requirements: JDK 17+ and the Android SDK (platform 36, build-tools 36). The Gradle wrapper
downloads Gradle 8.14.3.

```bash
cd android-admin
echo "sdk.dir=$ANDROID_HOME" > local.properties
./gradlew assembleDebug          # app/build/outputs/apk/debug/app-debug.apk (installs as "com.yallahaul.admin.debug")
./gradlew assembleRelease        # app/build/outputs/apk/release/app-release.apk (signed if a key is configured)
./gradlew testDebugUnitTest      # unit, server-contract and screenshot tests
./gradlew lintRelease
```

The app talks to `https://yallahaul.com`. For a staging store: `./gradlew assembleDebug
-PyhApiBaseUrl=https://staging.example.com` (HTTPS is required).

Screenshot tests render the real app under Robolectric against recorded store answers and write
PNGs to `app/build/screenshots/`. On networks that block Maven Central, add
`-ProbolectricRepo=https://maven-central.storage-download.googleapis.com/maven2/`.

## Signing

Keep the keystore and its passwords **out of git** (`*.jks`, `keystore.properties` are ignored).

```bash
keytool -genkeypair -v -keystore ~/keys/yallahaul-admin-release.jks -alias yallahaul-admin \
  -keyalg RSA -keysize 4096 -validity 10000
cp keystore.properties.example keystore.properties   # then fill in the path and passwords
./gradlew assembleRelease
```

Or set `YH_KEYSTORE_PATH`, `YH_KEYSTORE_PASSWORD`, `YH_KEY_ALIAS`, `YH_KEY_PASSWORD` in the
environment (e.g. CI secrets). **Back up the keystore**: Android only installs an update signed
with the same key as the installed app.

Before each release bump `versionCode` and `versionName` in `app/build.gradle.kts`.

## Architecture

Kotlin, Jetpack Compose + Material 3, MVVM with repositories, Coroutines/Flow, Hilt, Retrofit +
OkHttp + kotlinx.serialization, DataStore, WorkManager, Coil, Firebase Cloud Messaging, AndroidX
Biometric. Bottom navigation on phones, navigation rail on tablets/unfolded foldables; content is
capped at a readable width.

```
app/src/main/java/com/yallahaul/admin/
  core/model          API models (minor-unit money)
  core/network        ApiService, AuthInterceptor (token only to the store), error mapping
  core/session        SessionManager, Keystore-encrypted TokenVault
  core/data           repositories + payload builders (edits send only what the app edits)
  core/notifications  channels, FCM service, 15-minute fallback worker, registration
  ui/...              one package per screen (screen + ViewModel), shared components and charts
```

Backend pieces added for the app (see `docs/android-admin-audit.md`): `lib/mobile-auth.ts`,
`lib/mobile-devices.ts`, `lib/fcm.ts`, `lib/mobile-orders.ts`, `app/api/mobile/v1/*`, and the bearer
token support in `lib/auth.ts`. End-to-end check against a local copy of the store:
`scripts/mobile-api-e2e.ts` (refuses to run against the live store).

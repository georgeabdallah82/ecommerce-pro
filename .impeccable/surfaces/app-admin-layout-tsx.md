---
version: 1
slug: "app-admin-layout-tsx"
primary_target: "app/admin/layout.tsx"
related_targets: []
---

# Admin (back office) surface brief

Scope: every page under app/admin (shared shell first, then modules). Mode: operate.
Audience: the owner on a laptop (money, stock, reports, evenings), staff processing orders all day, a tablet in the shop/storeroom, quick checks on a phone.
Job: confirm, prepare and deliver orders; keep products, stock, buying and money right; all four must get faster.
Constraints: presentation layer only (no API, schema, permission or business-logic change); keep a light mode; areas map (lib/admin-areas.ts) and permissions reused; feature branch claude/admin-enterprise-redesign, not main.
Open decisions: none for the shell.

## Direction contract

THESIS: The back office is Yalla Haul's own brand at work, not a generic SaaS skin: warm ink and stone, quiet type, and the logo's speed lines marking where you are. It refuses the grey-plus-neon dashboard and the red-everywhere urgency of the old admin.

OWN-WORLD: Dark: warm ink ground #161513 with a darker rail #100f0e, paper-white text #f3f1ec, stone muted #a29d95, hairline rules at 8-15% paper. Light: the storefront's paper #f6f4f0, stone rail #ece8e1, ink #121212. Yalla red #d7261e only for the one main action per screen and for alerts; orange #ff7a1a only in the speed-lines mark. Tinted status chips. DM Sans for the interface, Bricolage Grotesque only for page titles. 7px corners, thin lines instead of boxes, numbers in tabular columns.

STORY: Staff open the admin and see at once what needs doing (the day's figures across the top of each work page), act on rows directly (ink row actions, bulk bar), and always know where they are (speed lines beside the current page, breadcrumbs). The owner finds money and stock pages calm and legible at night.

FIRST VIEWPORT: Left rail 244px: wordmark with the mark, "Search or jump to… Ctrl K", the areas with the current area open, the current page marked with the orange speed lines; person at the bottom. Slim top bar: breadcrumbs left; notifications and the page's one red primary action right. Page: Bricolage title and a plain sentence of status, then the day's figures as a ruled row (the most urgent underlined in orange), then filters and the table.

FORM: Yalla Haul brand (user steer after the first hand: professional, built from the brand's assets); assigned was list position 5 (souk slate board), seed:96a92a2344da280d; kept from the roll: tabular numbers (ikeda-datamatics), finished/archived rows in grey (character-goods catalog), thin rules instead of boxes (design annual plate section).

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"

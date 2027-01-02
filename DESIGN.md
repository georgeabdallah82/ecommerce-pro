---
name: Yalla Haul back office
description: The admin at admin.yallahaul.com — Yalla Haul's own brand at work, in a warm-ink dark theme and a paper light theme.
colors:
  ink-ground: "#161513"
  ink-surface: "#1b1a18"
  ink-rail: "#100f0e"
  ink-field: "#121110"
  paper-text: "#f3f1ec"
  paper-text-soft: "#d6d2ca"
  stone-muted: "#a7a29a"
  paper-ground: "#f6f4f0"
  paper-surface: "#fbfaf8"
  stone-rail: "#ece8e1"
  stone-border: "#d9d3ca"
  stone-border-soft: "#e6e1d9"
  ink-text: "#121212"
  stone-muted-light: "#5f5a54"
  yalla-red: "#d7261e"
  speed-orange: "#ff7a1a"
  success-dark: "#7fcf9a"
  danger-dark: "#ff8a82"
  warning-dark: "#eab96a"
  info-dark: "#8db8ff"
  success-light: "#18794e"
  danger-light: "#b42318"
  warning-light: "#8a5a0a"
  info-light: "#2457b8"
typography:
  page-title:
    fontFamily: "Bricolage Grotesque, DM Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "28px"
    fontWeight: 700
    lineHeight: 1.08
    letterSpacing: "-0.02em"
  section-title:
    fontFamily: "Bricolage Grotesque, DM Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 700
    letterSpacing: "-0.01em"
  body:
    fontFamily: "DM Sans, ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  table-heading:
    fontFamily: "DM Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    letterSpacing: "0em"
  figure:
    fontFamily: "DM Sans, ui-sans-serif, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 700
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
rounded:
  sm: "6px"
  md: "7px"
  lg: "8px"
  pill: "6px"
  status: "5px"
spacing:
  rail: "248px"
  rail-collapsed: "64px"
  topbar: "56px"
  row: "56px"
components:
  button-primary:
    backgroundColor: "{colors.yalla-red}"
    textColor: "{colors.paper-text}"
    rounded: "{rounded.md}"
  button-row-action:
    backgroundColor: "{colors.ink-text}"
    textColor: "{colors.paper-ground}"
    rounded: "{rounded.md}"
    height: "34px"
  field:
    backgroundColor: "{colors.ink-field}"
    textColor: "{colors.paper-text}"
    rounded: "{rounded.md}"
  status-pill:
    rounded: "{rounded.status}"
    padding: "3px 8px"
  figure-strip:
    backgroundColor: "{colors.ink-surface}"
    rounded: "{rounded.lg}"
---

# Design System: Yalla Haul back office

## Overview
**Creative North Star: "The brand at work"**

The back office is Yalla Haul's own brand doing its daily job, not a generic SaaS skin. It is built from the brand's assets: warm ink and stone from the storefront's printed-paper palette, quiet DM Sans for everything you read and type, Bricolage Grotesque only for page titles, and the logo's speed lines marking where you are. The Yalla red is kept for the one thing each screen wants you to do.

It deliberately rejects two looks: the grey-plus-neon analytics dashboard, and the red-everywhere urgency of the previous admin, where every row, count and tab was red. Work pages read like a ledger: a plain sentence of status under the title, the day's figures as one ruled strip, then the filters and the table. Orange means "you are here"; red means "do this" or "something is wrong"; everything else is ink, stone and paper.

This file covers the admin only (everything under `app/admin`, tokens in `app/admin/admin-brand.css`). The storefront has its own system in its own stylesheets.

**Key Characteristics:**
- Warm ink dark theme and a paper light theme, switched per person under Appearance.
- Thin hairlines instead of boxes and shadows; cards are flat.
- Figures in tabular numerals; table headings in sentence case.
- One red primary action per screen; row actions in ink.
- The orange speed-lines mark on the current page in the rail.

## Colors
Warm neutrals do almost all the work; two brand colours have strict, separate jobs.

### Primary
- **Yalla Red** (#d7261e, follows the store's Theme › Primary): the one main action per screen ("Create order", "Save changes"), alerts, and the current series in light-mode charts.

### Secondary
- **Speed Orange** (#ff7a1a): the "you are here" marker only — the speed-lines beside the current page in the rail, the underline on the chosen figure or tab, the keyboard focus outline, and the current series in dark-mode charts.

### Neutral
- **Ink Ground** (#161513): the dark page ground. **Ink Surface** (#1b1a18): tables, panels, figure strips. **Ink Rail** (#100f0e): the left rail. **Ink Field** (#121110): form fields.
- **Paper Text** (#f3f1ec) and **Paper Text Soft** (#d6d2ca): dark-theme text. **Stone Muted** (#a7a29a): labels, table headings, hints.
- **Paper Ground** (#f6f4f0), **Paper Surface** (#fbfaf8), **Stone Rail** (#ece8e1): the light theme's ground, surfaces and rail. **Ink Text** (#121212) and **Stone Muted Light** (#5f5a54): light-theme text.
- Hairlines are paper at 8–16% over ink in dark, and **Stone Border** (#d9d3ca) / **Stone Border Soft** (#e6e1d9) in light.
- Status colours are tinted chips with the word inside: success, danger, warning and info each have a dark value (#7fcf9a, #ff8a82, #eab96a, #8db8ff) and a light value (#18794e, #b42318, #8a5a0a, #2457b8).

### Named Rules
**The One Red Rule.** A screen has at most one red button. Row actions are ink, delete buttons are quiet until pointed at or focused, and counts are bold ink, not red chips.

**The You-Are-Here Rule.** Orange only marks a place or a choice: the current page, the chosen tab or figure, the keyboard focus, today's line in a chart. It never means "attention" (that is amber or red with words) and never decorates.

## Typography
**Title font:** Bricolage Grotesque (DM Sans fallback), only for page titles and section headings.
**Interface font:** DM Sans for everything else: labels, tables, fields, buttons.

### Hierarchy
- **Page title** (700, 28px, line-height 1.08, -0.02em): one per page, at the top.
- **Section title** (700, 17px, -0.01em): headings inside a page, such as "Needs your attention" or "At a glance".
- **Body** (400, 14px, line-height 1.5): sentences, table cells at 13–13.5px.
- **Table heading** (500, 12px, no tracking, sentence case): column names and phone-card labels.
- **Figure** (700, 24px, tabular numerals): the numbers in figure strips.

**The No-Shouting Rule.** No capitals-with-tracking labels. Labels above titles that only repeated the area were removed (the breadcrumb says it); labels that name the kind of record stay, in sentence case ("Quote", "Credit note").

## Layout
- **Shell:** a left rail (248px; 232px under 1360px; 216px under 1100px; 64px collapsed) holding the wordmark, "Search or jump to…" (Ctrl K), every area with the current area's pages open under it, and the person card. A slim top bar (56px) carries breadcrumbs, notifications and the account menu. Under 900px the rail becomes a drawer, the top bar shows the wordmark, and a bottom tab bar appears.
- **Work pages:** title and a plain status sentence, then the day's figures as one strip (four across from 900px, two across below), then filters and the table.
- **Tables:** rows around 56px on wide screens; under 900px (1280px on Orders) rows become one card per record with sentence-case labels above each value.
- **Density:** content is left-aligned in the main column; no page centres itself in a narrow column.

## Elevation & Depth
Flat. Surfaces are separated by hairlines and a slightly lighter surface, not shadows (`--admin-card-shadow: none`, `--admin-shadow-sm: none`). Shadows exist only for things that float above the page: menus and dialogs (`0 10px 28px -12px rgba(0,0,0,.6)` dark, `0 10px 28px -14px rgba(18,18,18,.22)` light), and the larger dialog shadow (`0 28px 70px -20px`). Buttons and cards do not lift on hover; the colour change is the feedback.

## Shapes
Gently squared corners: 6px for small controls, 7px for fields and buttons, 8px for panels and figure strips, 5px for status pills. No pill-shaped tabs or chips. A side bar on a rounded box is not used; a selected row in a table gets an inset edge, and a warning panel gets a thin tinted outline led by its icon.

## Components
- **Rail and breadcrumbs.** The rail lists every area; the current area opens its pages underneath, and the current page carries the orange speed-lines mark. Breadcrumbs name the area and page.
- **Figure strip.** The day's numbers in one bordered strip with hairline dividers; a figure that filters the list gets the orange underline when chosen. Used on Orders, Products, Inventory, Customers, Suppliers, Users, the money pages, area overviews and Home.
- **Buttons.** Primary: Yalla red, one per screen. Secondary: surface with a hairline. Row action: ink fill (the next step, such as "Confirm order"). Icon buttons keep their names for screen readers. Delete: quiet grey until pointed at or focused, then red.
- **Fields.** Their own field colour with a 1px line; on focus, a 2px ink outline. Boxed fields (search, money) draw the outline on the box, never a second box inside.
- **Status pills.** A tint and a word (5px corners, 12px, 600), such as "Received" or "Partially received" — never the raw code.
- **Tables.** Sentence-case headings, one hairline per row, row hover tint, tabular numbers; finished orders (delivered, cancelled, refunded) recede to soft ink. Receipts and invoices shown on screen keep their own paper styling.
- **Attention panels.** "Needs your attention" is a plain list of rows: a bold ink count, the words, an arrow.

## Do's and Don'ts
### Do:
- **Do** keep one red primary action per screen and make row actions ink.
- **Do** use the figure strip (hairline dividers, 8px corners) for a page's numbers.
- **Do** write statuses as words in a tinted pill with 5px corners.
- **Do** use sentence case for table headings, labels and section titles.
- **Do** target module classes from global CSS with `[class*="_name"]` or elements; the build renames module classes.
- **Do** give icon-only buttons an accessible name.

### Don't:
- **Don't** put red on every row, count or tab.
- **Don't** use orange for anything but "you are here": no decorative orange, no orange for warnings.
- **Don't** add capitals-with-tracking labels above titles.
- **Don't** add shadows to cards or lift buttons on hover.
- **Don't** put a coloured bar down one side of a rounded box.
- **Don't** restyle printed documents (receipts, invoices) with admin table rules.

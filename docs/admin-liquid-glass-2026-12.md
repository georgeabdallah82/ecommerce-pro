# Admin Liquid Glass and appearance (2026-12)

The admin has a Liquid Glass look whose strength each staff member sets for themselves. It comes in light, dark or
the device's setting. **Admin › Appearance** (also in the account menu) holds the controls. Nothing here reaches
the storefront.

## How it is built

**One knob.** `--lg-i` on `<html>`, from 0 (Minimal) to 1 (Maximum), drives every Liquid Glass token in
`app/admin/admin-glass.css`. Each token has a light and a dark version:

| Token | What it is |
| --- | --- |
| `--glass-fill` / `--glass-fill-strong` | Translucent surfaces: cards / things that float (menus, modals, search). Light ≥ 62% opaque, dark ≥ 63%. |
| `--glass-bar`, `--glass-sidebar` | Top bar, phone tab bar, sidebar. They carry small labels over moving content, so they stay ≥ 74% opaque. |
| `--glass-filter` | `blur(8 → 30px) saturate(1.15 → 1.8)`. |
| `--glass-sheen`, `--glass-edge`, `--glass-button-sheen` | Top reflection and edge light; off with **Glass reflections**. |
| `--glass-hair`, `--glass-shadow` | Hairline border and depth. |
| `--glass-panel` | What page modules' own cards use. |
| `--glass-art` | The soft colour behind the glass (brand accent, blue, warm, violet); off with **Background glow**. |

**Where the glass goes.** Backdrop blur is only on what floats over content: the top bar, the phone tab bar, the
sidebar, menus, search, modals and the phone menu. Cards get the translucent fill, the edge light and depth over
the glow, but no per-card blur, which keeps phones fast. Inputs, tables and text stay on the solid
`--admin-surface`. Without backdrop-filter support, or with "reduce transparency", the glass turns near-solid.
**Animated transitions** off, like the system's reduce-motion, stops transitions.

**Components.**
- `admin-nav.module.css`: sidebar, top bar, tab bar, account menu, search, phone menu.
- `admin-ui.module.css`: card, modal, buttons.
- 18 card and panel rules in page modules (dashboard, orders, products, customers, settings, chats, media, …)
  use `--glass-panel`.
- The older global classes (`.statCard`, `.dashboardPanel`, …) are restyled in `admin-glass.css`.
- `.adminShell` and `.adminMain` are now transparent, so the glow shows through.

**Dark mode** is its own palette: graphite surfaces (#0d0f12 page, #17191d cards), a faint cool edge light and real
shadows. It replaces the fixed dark colours that lived in `components/admin-theme-toggle.tsx`.

## Settings and saving

- `lib/admin-appearance.ts`:
  - `{ theme: light|dark|system, glass: 0–100, reflections, motion, background }`;
  - presets Minimal 0 · Subtle 25 · Balanced 50 · Strong 75 · Maximum 100;
  - defaults: light, Subtle, all effects on.
- **Per staff member**, in the existing `Setting` table under `admin.appearance:<userId>`, with no schema change.
  `PUT /api/admin/appearance` updates it; any staff member can change only their own row. It follows the person
  across devices and survives signing out.
- **This browser** keeps a copy in `localStorage['admin.appearance']`. The pre-paint script in `app/layout.tsx`
  applies it before the first paint, and only on `/admin` paths. The older `admin.theme` key is still read once.
- `components/admin-appearance.tsx` (provider in `app/admin/layout.tsx`):
  - applies changes live, with no reload;
  - follows the device in System mode and other tabs;
  - saves once the slider stops.
- `components/admin-appearance-settings.tsx`: the page has the theme segmented control, the slider with the five
  presets plus custom values, the three effects, a live preview built from the same tokens, and **Reset to
  defaults**.
- The account menu's Light/Dark switch uses the same saved appearance.

## Isolation

- Every rule in `admin-glass.css` is scoped to `body:has(.adminShell)` (tested).
- The pre-paint script runs only on `/admin`.
- The storefront stylesheets don't mention the glass tokens (tested).
- Checked in the browser: with the admin set to Dark and Maximum, the storefront in the same browser keeps its own
  colours.

## Tests

`tests/admin-liquid-glass.test.ts`.

## Phone fixes (after the first release)

- **The glow:** it banded on Android, because a fixed body background repeats as the page scrolls. It is now its
  own fixed layer (`body:has(.adminShell)::before`), uses brand red and orange only (the blue and violet are gone),
  and is softer.
- **The default:** now Subtle (25) instead of Balanced.
- **Dashboard Sales card:** the header wraps (the period switch goes full width under the title on phones), and the
  card's parts may shrink. On narrow phones the card and its chart had run past the screen edge.
- **Order alerts:** with alerts on, "Test alert" and "Turn off" open as a small glass menu from the bell on phones.
  They used to sit inline and pushed the profile photo off the top bar.

## Removed: solid surfaces and smooth motion (December 2026)

The owner asked to remove the glass look. Every glass token is now pinned to a plain value at the end of
`app/admin/admin-glass.css` (opaque panels, no blur, no edge shine, no coloured light behind the page), whatever level,
reflections or background a staff member had saved. Appearance keeps only the theme (light, dark, system) and an
**Animations** switch; the saved glass values are ignored.

Smooth motion lives in `app/admin/admin-motion.css` (loaded last): colours, borders and shadows ease on hover, buttons
press lightly, table rows fade their hover, a page's blocks fade in one after another, menus and the notifications
panel ease down, dialogs scale in gently and toasts slide up. 140-260ms with one easing curve. Page-level entrances are
opacity only, so dialogs are never caught inside a moving page. Everything stops when the device asks for less motion
or Animations is off.

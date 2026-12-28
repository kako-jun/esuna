# DESIGN.md

Esuna — Design System

## 1. Visual Theme & Atmosphere

Audio-first 3x3 navigation UI. A full-screen grid on deep navy, with only 1px divider lines between cells and no outer frame or dead margin. The center cell is larger than the surrounding eight cells so that the main content preview is easier to hit and easier for a sighted helper to inspect. Audio is the primary interface, and the visual layer exists to expose current state and current content at a glance.

Dark theme by default, with a user-switchable light theme (see §2). No smooth transitions.

Inspirations: FC Final Fantasy command menus, Dragon Quest spell selection, 8-bit RPG interfaces.

## 2. Color Palette & Roles

CSS custom properties in `globals.css`.

| Variable            | Value     | Usage                        |
| ------------------- | --------- | ---------------------------- |
| `--ff-bg`           | `#05070c` | Near-black navy background   |
| `--ff-panel`        | `#0b1220` | Interactive panel cells      |
| `--ff-panel-dark`   | `#020409` | Sunken surface (empty / unimplemented cells) |
| `--ff-border`       | `#ffffff` | Outer borders (white)        |
| `--ff-border-inner` | `#aaaaff` | Inner borders (soft blue)    |
| `--ff-text`         | `#ffffff` | Primary text                 |
| `--ff-text-dim`     | `#aaaaff` | Secondary/empty cell text    |
| `--ff-cursor`       | `#ffffff` | Active cursor indicator      |
| `--ff-selected-bg`  | `#13233c` | Selected/focused cell        |
| `--ff-gap`          | `#03060b` | Grid gap color               |

Contrast ratio: white on panel ≈ 18.7:1, dim text on panel ≈ 8.8:1 (WCAG AAA). Navy and white are the entire palette. Status kinds (loading / failure / blocked) are distinguished by their text labels, never by hue — no warm colors anywhere.

### PWA App Icon

The app icon previews the app's 3×3 screen layout rather than using a pictorial symbol. It uses a `#14243a` navy canvas, white internal dividers, a larger center cell, and no outer frame. `frontend/public/icon.svg` is the source; `pwa-icon-192.png` and `pwa-icon-512.png` are generated from it.

The sunken surface (`--ff-panel-dark`) must read as clearly different from the panel at a glance: it marks cells that do nothing when pressed (empty slots and unimplemented entries), in both themes.

### Light theme

Settings (7th cell: 表示） switches `ui.theme` between dark and light; `auto` (the default) follows the OS `prefers-color-scheme`. The resolved theme is applied as `<html data-theme>` before first paint by an inline script in `index.html`, and the same variable names are redefined with inverted lightness — the navy identity stays, only polarity flips:

| Variable            | Light value | Usage                        |
| ------------------- | ----------- | ---------------------------- |
| `--ff-bg`           | `#d7deee`   | Pale periwinkle background   |
| `--ff-panel`        | `#f8fafd`   | Interactive panel cells      |
| `--ff-panel-dark`   | `#b9c9e6`   | Sunken surface               |
| `--ff-border`       | `#0b1220`   | Outer borders (dark navy)    |
| `--ff-border-inner` | `#3a4a7a`   | Inner borders (deep blue)    |
| `--ff-text`         | `#0b1220`   | Primary text                 |
| `--ff-text-dim`     | `#3a4a7a`   | Secondary/empty cell text    |
| `--ff-cursor`       | `#0b1220`   | Active cursor indicator      |
| `--ff-selected-bg`  | `#b7ccf5`   | Selected/focused cell        |
| `--ff-gap`          | `#8fa1c4`   | Grid gap color               |

Light contrast: text on panel ≈ 17.9:1, dim text on panel ≈ 11.4:1, dim text on the sunken surface ≈ 7.1:1 — the same AAA level as dark. Polarity preference varies by eye condition (glare-sensitive users read light-on-dark more easily; users with cloudy lenses often read dark-on-light more easily), which is why the choice belongs to the user, not the app.

Two known limits: once the user presses the 表示 toggle, the choice is stored as an explicit 'light'/'dark' and there is no UI path back to 'auto' (while in 'auto', OS theme changes are followed live); and the PWA manifest cannot follow a runtime setting, so its colors are fixed: the installed-app splash screen is light (`background_color` #f3fbf7, same as libra) while `theme_color` stays dark.

## 3. Typography Rules

### Font Family

| Context | Family                                             |
| ------- | -------------------------------------------------- |
| All     | `"BIZ UDGothic", "Hiragino Sans", "Yu Gothic", sans-serif` |

BIZ UDGothic loaded from Google Fonts. Use a readable Japanese UD font everywhere.

### Type Scale

| Element       | Size                             | Notes                |
| ------------- | -------------------------------- | -------------------- |
| Grid items    | `clamp(1.15rem, 2.5vw, 1.8rem)`  | Fluid scaling        |
| Body          | `16px`                           | Base size (raised for low vision, #21) |
| Status bar    | `0.95rem`                        |                      |
| Cursor marker | `0.7em`                          | Relative to parent   |

Line height: `1.45` in grid items. `white-space: pre-wrap`.

### Line Breaking (Japanese)

Text must not break in the middle of a word. `word-break: keep-all` is combined with explicit break opportunities (zero-width space) from `lib/phrase-break.ts`: authored positions for fixed copy, `Intl.Segmenter`-based ones for the center column. `word-break: auto-phrase` is not relied on because few browsers support it. Rules for grid labels are in `docs/grid-layout.md`.

## 4. Component Stylings

### 3x3 Grid (Primary UI)

```css
display: grid;
grid-template-columns: minmax(0, 0.85fr) minmax(0, 2.3fr) minmax(0, 0.85fr);
grid-template-rows: minmax(0, 0.85fr) minmax(0, 2.3fr) minmax(0, 0.85fr);
gap: 1px;
padding: 0;
```

Full viewport: `100vw × 100vh`, `overflow: hidden`.

### Grid Cell

- Background: `var(--ff-panel)`
- No per-cell border: the 1px gap shows the container's `--ff-border-inner` as divider lines
- Side-column cells (`.grid-item-side`): `word-break: keep-all`, no padding, and a smaller fluid size (`clamp(1rem, 2.2vw, 1.6rem)`). Labels in side cells must carry authored line breaks at word boundaries (e.g. `次の\nコメント`); center-column cells (`.grid-item-center`) wrap at phrase boundaries (`.grid-item-phrases`, only where `Intl.Segmenter` exists), falling back to dense wrapping when long content would not fit
- Center-column text is clipped to its cell (`overflow: hidden`); content taller than the cell is top-aligned (`lib/phrase-fit.ts`) in every browser, with or without `Intl.Segmenter`, so the beginning stays visible. Side cells are not clipped: labels fit at the default font size, and with an enlarged browser font the overflow stays visible
- The double-border treatment (2px white + inner blue outline) is used on the status bar and status panels
- Text: centered, flex
- Hover: `var(--ff-selected-bg)`
- Focus: `3px inset white box-shadow` + outline
- Disabled: `var(--ff-panel-dark)`, `var(--ff-text-dim)`, opacity adjusted

### Active Cell Cursor

- `::before` pseudo-element: `▶` (Unicode `\25B6`)
- Position: absolute left `6px`, vertically centered
- Animation: `ff-blink 0.8s step-end infinite`

### Outer Edge

- No outer frame
- No margin around the 3x3 grid
- The grid should touch the viewport edges directly

### Status Bar

- Position: fixed top `12px`, centered
- Background: `var(--ff-panel)`
- Double-border (same pattern as grid)
- Padding: `6px 16px`
- Z-index: `1000`
- Recording state: `ff-blink 0.6s step-end infinite`

### Caregiver Menu (the only non-grid screen)

A separate full-screen page for a sighted helper (`.caregiver`). It never adds anything to the user's 3x3 screens. Same color tokens in both themes, no radius, shadows, or transitions.

- Header: title and a top-right 閉じる button (double border), vertically centered with each other (the title is visually hidden on low landscape screens, see below). The title, tabs, and tab panel content share the same left edge
- Tabs for each section (使用準備 / 音声 / おまかせ / パネル / 設定の保存 / 削除 / クレジット / このアプリ, in that order); the current one uses `--ff-selected-bg`, bold text, and a thick bottom border (not color alone)
- Body text is 16px regular weight; buttons and links are at least 48px tall
- Short copy stays on one line by shrinking within a readable range rather than wrapping: the three links in one row (12px to 16px, tightening their side padding first), and the footer caption (12px to 14px). These ranges are at the default 16px browser font; the floors and ceilings are also expressed in `rem`, so a larger browser font setting scales them up. Nothing goes below these floors: copy that does not fit at the floor wraps into two lines at a single chosen clause boundary, such as after a comma. Install steps and longer sentences keep 16px and wrap at word boundaries. This applies only to the caregiver menu; 3x3 grid labels are read by low-vision users and are never shrunk for this
- No explanatory sentences in the menu, and no tab much taller than the screen (#164): クレジット switches between 声 / 禁止事項 / Esuna の禁止事項 / ライセンス, and the switch stays in view while scrolling when the panel is tall enough for it. On landscape screens 500px tall or less, 使用準備 and 音声 use two columns, the クレジット switch is a column on the left (on top when large text leaves too little width or height), the tab strip and 閉じる share one row, and the title is visually hidden (still announced) so the tabs get the width
- The tab panel scrolls when its content does not fit (the exception to the no-scroll rule)
- The パネル tab hosts the panel editor shared with libra (`masumel/editor` from kako-jun/masumel). Its colors come from the `--mm-*` variables, mapped in `.panels-section` to the same navy and white tokens: fixed cells and disabled buttons use `--ff-panel-dark` with `--ff-text-dim`, the primary 保存 button inverts (`--ff-text` background, `--ff-bg` text), and errors and warnings use `--ff-selected-bg` with `--ff-text`. As everywhere, errors and warnings are told apart by their words, not by hue
- Footer: a caption and a filling ring showing the time left before the 60-second auto-close (stepped under reduced motion)

## 5. Layout Principles

### Full-Screen Layout

- `html, body, #app`: `100vh × 100vw`
- `overflow: hidden`
- `box-sizing: border-box` globally
- No scrolling. Everything fits in the viewport (exception: the caregiver menu tab panel).

### Grid Sizing

- Center cell is larger than the outer eight cells
- Divider lines are `1px`
- Container padding: `0`
- No max-width constraint

### Spacing

Minimal. The grid fills everything.

- Status bar padding: `6px 16px`
- Grid container padding: `0`

## 6. Depth & Elevation

### Z-Index

| Layer      | Value | Element     |
| ---------- | ----- | ----------- |
| Grid       | auto  | Main grid   |
| Status bar | 1000  | Floating notification |

### Shadows

None. Depth comes from border layering (double-line effect).

### Border Radius

None. Sharp rectangles everywhere — pixel-accurate to FC FF.

## 7. Do's and Don'ts

### Do

- Use `BIZ UDGothic` everywhere
- Keep the grid flush with the viewport edges
- Make the center cell larger than the surrounding cells
- Use `step-end` timing for all animations — no smooth transitions
- Keep the 3x3 grid as the sole navigation structure of the user's screens (the caregiver menu is the only exception)
- Map keyboard numbers 1-9 directly to grid cells
- Use `clamp()` for responsive font sizing
- Include full ARIA: `role="grid"`, `role="gridcell"`, `aria-activedescendant`
- Announce all interactions via Web Speech API

### Don't

- Add smooth transitions. `transition: none` is deliberate — retro snappiness
- Use border-radius on any element
- Add colors outside the navy/white/blue palette
- Create scrollable content — everything fits in viewport (exception: the caregiver menu tab panel)
- Do not use decorative pixel fonts
- Add shadows or gradients

### Animations

| Animation  | Duration | Timing    | Usage             |
| ---------- | -------- | --------- | ----------------- |
| `ff-blink` | 0.8s     | `step-end` | Cursor blink     |
| `ff-blink` | 0.6s     | `step-end` | Recording status |

Step-end only. No easing. No smooth fades.

## 8. Responsive Behavior

No traditional breakpoints. The design uses:

- `clamp(1rem, 2.1vw, 1.5rem)` for fluid font scaling
- `100vw / 100vh` for full-screen fill
- Equal `1fr` distribution handles all screen sizes

Audio-first means responsive design focuses on touch targets and screen reader compatibility, not content reflow.

## 9. Agent Prompt Guide

### CSS Variable Quick Reference

```
--ff-bg:           #05070c  (near-black navy)
--ff-panel:        #0b1220  (cell panel)
--ff-panel-dark:   #020409  (sunken surface)
--ff-border:       #ffffff  (white border)
--ff-border-inner: #aaaaff  (blue border)
--ff-text:         #ffffff  (white text)
--ff-text-dim:     #aaaaff  (dim text)
--ff-selected-bg:  #13233c  (focus blue)
--ff-gap:          #03060b  (gap navy)
```

### When generating UI for this project

- Full-screen 3x3 grid. No other layout structure
- BIZ UDGothic. Prefer readability over retro styling
- Double-border on everything (white outer, blue inner)
- `step-end` animations only. No smooth transitions
- Navy/white/blue palette exclusively. No warm colors, no grays
- Keyboard-first: 1-9 keys map to cells, arrows navigate
- ARIA-heavy: every cell needs gridcell role, labels, selected state
- Web Speech API speaks every interaction
- No border-radius, no shadows, no gradients
- High contrast (≈18.7:1 for primary text) is an accessibility requirement, not an aesthetic choice

### Color Emotion Reference

- **Near-black navy (#05070c):** Authority, depth, the menu void
- **Panel (#0b1220):** Interactive surface, selectable
- **White (#ffffff):** Text, borders, the cursor — everything active
- **Dim blue (#aaaaff):** Inactive, empty, waiting
- **Selected (#13233c):** Focus, chosen, ready to execute

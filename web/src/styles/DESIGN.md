# Agent Commons Web — Design System v3 ("Calm · Precise · Alive")

This document is the contract for every web/desktop surface. Read it before you touch any style.

## Principles
1. **Calm**: neutral graphite (dark) / warm porcelain (light) surfaces, ONE accent (`--t-accent` iris). Status colors only for status.
2. **Precise**: 4px spacing grid; radii `--ac-radius-xs 6 / sm 8 / md 10 / lg 14 / xl 20`; hairline borders (`--ac-border`, `--ac-border-strong`, `--ac-border-subtle`). No dashed borders, no heavy outlines, no crayon/doodle remnants.
3. **Alive**: every state change has feedback; motion is short, eased, and disabled under reduced motion.

## Tokens (tokens.css — never hard-code colors)
| Purpose | Token |
|---|---|
| Window frame / sidebar | `--ac-surface-1` |
| Main canvas | `--ac-surface-0` (`--t-bg`) |
| Card / input / subtle well | `--ac-surface-2` |
| Raised card | `--ac-surface-3` |
| Popover / modal / drawer | `--ac-surface-elevated` |
| Text: title / body / secondary / tertiary | `--t-text` / `--t-body` / `--t-muted` / `--t-dim` |
| Hover / stronger hover / pressed | `--ac-hover` / `--ac-hover-strong` / `--ac-pressed` |
| Accent fill / soft / border / glow | `--t-accent` / `--ac-accent-soft` / `--ac-accent-border` / `--ac-accent-glow` |
| Focus ring | `box-shadow: 0 0 0 3px var(--ac-focus)` + `border-color: var(--t-accent)` |
| Depth | `--ac-shadow-sm` / `--ac-shadow-md` / `--ac-shadow-popover` / `--ac-shadow-modal`; top highlight `--ac-highlight` |

## Typography
- UI font `var(--t-sans)`; display headings `var(--ac-display)` with `letter-spacing: -0.015em`.
- `var(--t-mono)` ONLY for code, IDs, `#seq`, commands, paths. Never for labels, buttons, tabs, counts in prose.
- Scale: 11 (overline, uppercase .04em, `--t-dim`) · 12 (meta) · 13 (controls) · 14/14.5 (body) · 15 (panel titles) · 18–20 (dialog titles) · 24+ (empty states).
- Weights: 400 body, 500 controls, 600 titles. Avoid 700+.

## Components (reuse these class contracts)
- **Buttons** `.d-btn` (secondary), `.d-btn--primary`, `.d-btn--ghost`, `.d-btn--danger`. Height 32 desktop / 44 touch. Radius `sm`.
- **Inputs** `.d-input`: surface-2, hairline, accent border + focus ring on focus.
- **Segmented / tabs**: track `--ac-hover` radius `sm` padding 3; active item `--ac-surface-3` + `--ac-shadow-sm`. Never boxed/bordered tab buttons.
- **Chips / badges**: radius pill, 11–12px, soft tinted bg, no border unless needed.
- **Dialog shell** (`.channel-panel-card`, `.settings-panel`, …): `--ac-surface-elevated`, radius `xl`, `--ac-shadow-modal`, header 56px with 15–16px/600 title + ghost icon close (no text "关闭" button), body padding 20–24, optional footer with right-aligned actions.
- **Drawer**: same surface, slides from the edge, header 56px.
- **List rows**: 8–10px padding, radius `sm`, hover `--ac-hover`, selected `--ac-accent-soft` (or surface-3 + shadow-sm).
- **Empty states**: centered icon in a 44px soft tile, 15px title, 13px muted body, one primary action.
- **Key/value facts**: 2-column grid, label 12px `--t-muted`, value 13px `--t-text`. Translate raw enums (`online`, `runner`, …) into human words.

## Motion (motion.css owns all keyframes)
| Token | Use |
|---|---|
| `--ac-duration-press` 90ms | active/press scale(.97) |
| `--ac-duration-fast` 150ms | hover, color, popover in |
| `--ac-duration-base` 200ms | backdrops, small content swaps |
| `--ac-duration-panel` 280ms | dialogs, drawers, sheets |
| `--ac-ease-out` | default enter curve |
| `--ac-ease-spring` | dialogs and things that "land" |

Keyframes available: `ac-fade-in`, `ac-backdrop-in`, `ac-modal-in`, `ac-drawer-in`, `ac-drawer-in-left`, `ac-sheet-up`, `ac-pop-in`, `ac-pop-up`, `ac-rise`, `ac-content-in`, `ac-shimmer`, `ac-ping`, `ac-spin`, `ac-flash`.
Rules: animate only `opacity`/`transform` (plus colors). Never animate layout properties in lists. Tab/section switches use `ac-content-in` on the new panel body. Reduced motion is automatic via tokens.

## Layering rules
- Load order (main.tsx): tokens → foundation → app (legacy) → shell → conversation → overlays → topics → motion.
- Component CSS imported from TSX loads lazily AFTER motion.css: keep its selectors single-purpose and token-based.
- When restyling legacy markup that lives in `app.css`, delete or rewrite the legacy block instead of stacking overrides. No new `!important`.

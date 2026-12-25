# DSH Multi-Monitor Auto UI Zoom (`dsh-ui-zoom-bslab` v0.1.3)

> [简体中文](./README.md) | **English** | Website: [bslab.cn](https://bslab.cn)
>
> **v0.1.3 Highlights**: Adds declaration-level `--dsh-ui-scale` idempotency guards and dynamic `<style>` baseline recalculation, expanding automatic font scaling across all companion BSLab plugins while excluding full-screen animated theme backdrops.

A **multi-monitor auto UI zoom** plugin for **DeepSeek Harness (DSH)** desktop by BSLab.
When an external display (e.g. Studio Display / 4K / 5K monitor) is connected and DSH sits on your laptop secondary display, the interface fonts and controls scale up cleanly. Unplug for single-screen travel or drag DSH onto the primary large monitor and it automatically restores `100%` scale—with zero popover offset.

---

## What It Solves

- **Tiny UI on a Secondary Laptop Screen**: Sitting slightly farther from a laptop display beside a large external monitor makes default fonts tiring to read during long coding or review sessions.
- **Manual Rescaling Every Time You Undock**: Switching between docked desk mode and mobile single-screen mode shouldn't require manually toggling zoom levels.
- **Broken Popover Coordinates**: Naive CSS `zoom` hacks often shift menus and tooltips away from their trigger buttons.

---

## Core Behavior

| Scenario | Behavior |
| :--- | :--- |
| **External monitor attached + DSH on secondary display** (logical width ≤ `smallScreenMaxWidth`, default `1920`) | Scales sidebar, header, model buttons, composer, and message text cleanly to the configured factor (default **`120%`**) |
| **Unplugged / single-screen laptop mode** | Restores **`100%`** scale automatically |
| **Moved onto external large display** (logical width > `1920`) | Restores **`100%`** scale automatically |
| **Manual Always-On / Off** | Overrides auto-detection with your chosen factor or `100%` |

---

## Configuration & Shortcuts

Open **Settings → General → Full UI Auto Zoom** to switch between **Auto (Docked Secondary)** / **Always On** / **Off**, and adjust zoom from **`105%` to `135%`** in `5%` steps (default `120%`).

| Shortcut | Action |
| :--- | :--- |
| `Option + Command + =` | Zoom in by `5%` |
| `Option + Command + -` | Zoom out by `5%` |
| `Option + Command + 0` | Toggle between `100%` (Off) and Auto mode |

Default bundle config (`cordis.patch.yml`):

```yaml
config:
  enabled: true
  mode: "auto-docked"
  scalePercent: 120
  smallScreenMaxWidth: 1920
```

---

## How It Works

- **Display Probe with Safe Fallback**: Queries the local `/display-state` endpoint (protected by DSH `0.3.0` peer auth pass-through, `GET`-only checks, `Origin`/cross-site guards, and `nosniff` headers). When probing fails, it falls back to `window.screen.isExtended` (preserving a known external state or defaulting safely to single-screen when unavailable).
- **Style Ownership & Lossless Restore**: Tracks both original and applied CSS text for rewritten style elements as well as the original inline `--dsh-ui-scale` value/priority on `documentElement` and `body`, restoring only changes still owned by this plugin when disabled or unmounted.
- **Smooth Updates**: Batches DOM updates with `requestAnimationFrame`, caches initial display state to prevent first-paint flicker, throttles forced re-probes, and strictly clamps scale bounds.

---

## Installation

```bash
dsh plugin add dsh-ui-zoom-bslab
```

Or search **`dsh-ui-zoom-bslab`** (or keywords: `zoom`, `ui-zoom`, `auto-zoom`, `multi-monitor`, `ui-scale`, `hidpi`, `studio-display`) in the DeepSeek Harness Plugin Market and click Install.

## Changelog

### v0.1.3
- Added declaration-level `--dsh-ui-scale` idempotency guards and baseline recalculation when plugin `<style>` tags update dynamically.
- Expanded automatic UI scaling coverage across all companion BSLab plugins while excluding full-screen animated theme backdrop layers.

### v0.1.2
- Added vector icon, bilingual marketplace description, and expanded search keywords.
- Expanded bilingual documentation with configuration details, display probe fallback, and style ownership restoration notes.

### v0.1.1
- Fixed display probe fallback logic using `window.screen.isExtended`.
- Added strict style ownership tracking and restoration for patched `<style>` tags and inline `--dsh-ui-scale` properties.
- Passed DSH `0.3.0` peer auth through `guardDshRouteHandler`.

### v0.1.0
- Initial release with multi-monitor auto zoom, single-screen/large-display restore, keyboard shortcuts, route security guards, rAF batching, and cached first-paint anti-flicker.

## Local Testing

```bash
npm test
```

## License

MIT License · BSLab ([GitHub](https://github.com/bslab-cn/dsh-ui-zoom-bslab))

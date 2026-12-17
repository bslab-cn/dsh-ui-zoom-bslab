# DSH Multi-Monitor Auto UI Zoom (`dsh-ui-zoom-bslab` v0.1.0)

> [简体中文](./README.md) | **English**
>
> **Multi-Monitor Auto UI Zoom for DeepSeek Harness (DSH)** — automatically scales fonts, sidebars, and controls cleanly when DSH sits on your laptop secondary display alongside an external monitor (e.g. Studio Display), and restores 100% scale on single-screen travel or when moved onto the main display—with zero popover offset.

---

## Key Features

- **Smart Multi-Display Auto Zoom**: Scales UI cleanly (default `120%`, configurable `105%–135%`) when an external monitor is attached and DSH is on the smaller secondary display.
- **Instant Restore**: Automatically returns to `100%` when unplugged (single-screen laptop mode) or dragged onto the primary large display.
- **Zero Popover Offset & Keyboard Controls**:
  - `Option + Command + =` / `-`: Zoom in / out by 5%
  - `Option + Command + 0`: Toggle between `100%` and Auto mode

## Testing

```bash
npm test
```

## License

MIT

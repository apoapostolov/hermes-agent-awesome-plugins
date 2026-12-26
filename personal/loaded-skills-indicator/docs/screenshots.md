# Screenshot provenance — Loaded Skills Indicator 1.0.0

All images are rendered from the shipped `desktop/plugin.js` under stubbed
`@hermes/plugin-sdk` and React modules, with a synthetic skill fixture (6 in
context, 2 pruned, 10 available). They are renderer-harness captures, not native
Desktop window captures, and contain no real skill library or account data.

Retake with `python3 scripts/retake_loaded_skills_screenshots.py` from the
repository root. The script runs `desktop/plugin.js` offscreen through Blood
Native Kit (`bnk session`), mirrors the outputs into both editions and the
installed plugin, and closes every tab it opens.

| File | Scene / exact page state | Viewport | Version | Reproduce |
| --- | --- | --- | --- | --- |
| `docs/screenshot.png` | Docked `Skills` pane, `loaded` view selected, `github` selected with `SKILL.md` preview open, 6 in context / 2 pruned, status-bar chip visible | 1200 × 760 | 1.0.0 | `scene=panel` |
| `docs/chip.png` | Status-bar chip `● 6 ⊘ 2` with the chip popover open above it, grouped `In context · 6` and `Pruned · 2` | 760 × 440 | 1.0.0 | `scene=chip` |
| `media/pane-loaded.png` | Copy of `docs/screenshot.png` for the plugin README's older image path | 1200 × 760 | 1.0.0 | `scene=panel` |
| `media/popover.png` | Copy of `docs/chip.png` for the plugin README's older image path | 760 × 440 | 1.0.0 | `scene=chip` |
| `media/pane-available.png` | Docked `Skills` pane, `available` view selected, grouped categories with descriptions and `github` Markdown preview open | 1200 × 760 | 1.0.0 | `scene=available` |

The main README gallery uses `personal/loaded-skills-indicator/docs/screenshot.png`.

# LIMITATIONS

Personal edition of **Better Prompter** (`better-prompter`). It cannot be listed in the Hermes Plugin Catalog as it stands: it reads and clicks the app's own composer and queue markup, which is not a plugin contract. This file records every reach, why it is there, and the gate output that names it.

## Catalog gate output

Command:

```bash
hermes plugins validate --install-deps C:/git-public/hermes-agent-awesome-plugins/personal/better-prompter
```

Result (pasted, not summarised):

```text
✓ manifest — plugin.yaml parses
✓ manifest fields — name, version, description present
✓ requires_hermes — not declared
✓ config schema — not declared
✓ requires_env — all entries UPPER_SNAKE
✓ oauth — not declared
✓ loadable — entry: __init__.py, desktop/plugin.js
✓ python dependencies — none declared
✓ capability probe — register() ran in isolation
✓ declared tools — matches registrations
✓ declared hooks — matches registrations
✓ declared middleware — matches registrations
✓ built-in tool collisions — no tools to check
✓ security scan — safe
✓ no core override — no runtime rebinds of Hermes core
✗ desktop surface — app DOM reach (desktop/plugin.js:459)
⚠ desktop surface review (catalog rule 8: SDK surface only): app markup
selector (desktop/plugin.js:43); app markup selector (desktop/plugin.js:48);
app markup selector (desktop/plugin.js:49); app markup selector
(desktop/plugin.js:50); app markup selector (desktop/plugin.js:51); app markup
selector (desktop/plugin.js:52); app markup selector (desktop/plugin.js:218).
Use ctx.files / ctx.os / host.request and SDK slots, or open an issue for the
hook you need.
◆ Isolation — runs in the plugin host (plugins.isolation: host)

Validation failed.
```

Line 459 is the `MutationObserver` on `document.body`; lines 43 and 48-52 are the selector constants; line 218 is the row lookup inside the glyph's click handler.

## The reaches

### 1. Queue rows are found by their leading comment glyph

`[data-slot="composer-status-stack"] [data-slot="status-row"]` with `.status-row-icon .codicon-comment`. A queued prompt is the only status row whose leading slot is that glyph (`queue-panel.tsx`, `leading={<Codicon name="comment" />}`). Subagent, background and notice rows carry a spinner or a dot instead, so they are skipped.

Breaks if the queue panel changes its leading glyph, or if another status row starts using `comment`.

### 2. The glyph is inserted inside the message column

`.status-row-content`, as its first child, so the row's four-column grid (`--status-action-width`, `--status-icon-width`, content, actions in `status-stack.css`) is left alone and the app's hover-revealed action column keeps its position.

Breaks if `StatusRow` stops rendering `.status-row-content`, or if the app starts assuming the content column has exactly one child. React owns its own nodes and updates them by reference, so an extra sibling does not break its reconciliation; a structural rewrite that reads `children[0]` would.

### 3. The row's Steer button is matched by its icon

`svg[class*="steering-wheel"]` (classic shell, `tabler-icon-steering-wheel`) or `svg[data-pixel-icon="joystick"]` (portal shell, where `TABLER_PIXEL` maps `SteeringWheel` to the `joystick` pixel glyph). Fallback: a button in the row whose `aria-label` contains "steer", which only works in English.

Breaks if the icon changes, or if the pixel mapping is renamed. The fallback keeps the English UI working.

### 3a. With no running turn the glyph clicks the row's Send button

`svg[class*="corner-down-left"], svg[data-pixel-icon="corner-down-left"]`, with an `aria-label` fallback matching `send` or `next`. The glyph never disables: when the core steer button is absent it sends the queued message now and its tooltip says which action it will take.

Breaks if the Send icon changes in both icon sets and the label is translated. The click then does nothing; the glyph still remains clickable.

### 4. The primary send button is the form's submit button

`[data-slot="composer-trailing-actions"] button[type="submit"]`; its label is the first child `<span>`. The Ctrl label is a CSS pseudo-element over that hidden span, because the app owns the text node and rewrites it on every render; replacing the text would be clobbered by the next render.

Breaks if the send button stops being `type="submit"` or moves out of the trailing-actions cluster. In the classic icon-only composer the button has no label span, so only the redirect applies there.

### 5. The composer is scoped by its root and its editor

`[data-slot="composer-root"]`, `[data-slot="composer-rich-input"]`, `[data-slot="composer-attachments"]`, `[data-slot="composer-fade"]`. The transcript's edit composer uses `[data-slot="aui_edit-composer-root"]` and is therefore never matched.

### 6. The queued-edit banner has no data-slot

`QueuedEditBanner` in `chat-bar-parts.tsx` ships no stable attribute, so edit mode is detected by the class substring `bg-accent/18` inside `[data-slot="composer-fade"]`. While it matches, the fallback leaves Ctrl+Enter to the app. If the banner's classes change, the guard stops matching and Ctrl+Enter would steer an edit-in-progress into the live turn.

### 7. The glyph is a codicon element, not the SDK `Codicon` component

A disk plugin may import only `@hermes/plugin-sdk`, `react` and `react/jsx-runtime`; `react-dom` is not on that list, so a plugin cannot mount a React component into an app-owned node. The glyph is therefore `<i class="codicon codicon-debug-step-over">`, the same font glyph and class the app's own Codicon renders.

Consequence: under the portal shell the rest of the composer draws Pixelarticons and this one glyph stays a codicon. It is the same glyph the app's own Steer button uses.

### 8. A body-wide `MutationObserver`

`document.body`, `{ childList: true, subtree: true }`, debounced with `ctx.setTimeout` (not `requestAnimationFrame`: a backgrounded window stops running frames). Decoration is idempotent and only writes when something is missing, so its own mutations settle after one pass. Every node, attribute, listener, timer and the observer itself are removed on dispose.

## Behaviour that is deliberately not implemented

- **No `session.steer` RPC.** The glyph and both Ctrl paths click the app's own buttons, so queue retirement, transport freezing, draft clearing and failure toasts stay app-owned. A plugin-side RPC would skip all of them.
- **No text injection on Ctrl+Enter.** With no steer available the shortcut presses the composer's primary button; it never types, clears or sends text itself. The button is skipped when it reads Stop or the draft is empty.
- **The icon-only queue button beside the primary button is untouched.** Ctrl+click on it still queues. The request named the button that reads "Queue message" and asked for its label to change, which is the primary button in queue mode.
- **The tooltip does not change.** Its content is a React node owned by the app; only the label inside the button is swapped.
- **No settings.** There is nothing to configure, so nothing is written to `ctx.storage` or to app storage.

## Checklist before listing a public edition

- [ ] A composer slot or SDK hook that renders a control inside a queued row.
- [ ] A supported way to route a send as a steer from a plugin without clicking app UI.
- [ ] A queued-row slot that also exposes the row's Send action.
- [ ] A keybinding contribution that can claim Ctrl+Enter while a turn is running.

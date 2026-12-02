# Better Prompter

Two changes to the Hermes Desktop prompt composer: a steer glyph on each queued message, and Ctrl to send as Steer while a turn runs or as a normal send when no session has started.

Personal edition. It reaches into the app's own composer and queue DOM, so it sits outside the plugin SDK contract; see [LIMITATIONS.md](LIMITATIONS.md) for every hook it depends on.

![Better Prompter](docs/hero.png)

## Steer a queued message from its row

Every queued message in the queue drawer carries the app's pixel joystick glyph in front of its text, at the same size and colour as the icons beside it. Clicking it delivers that entry as a mid-turn steer, without opening the row's hover actions first.

The click is forwarded to the row's own Steer button when that button exists, so the app still sends the steer request, retires the queue entry, freezes `@terminal` chips and reports a refused steer. Some server-owned rows ship with no action buttons at all. There the glyph sends the entry's text through the app's own `session.steer` request and removes the row with its Delete control. With no running turn the text goes through the composer instead and is queued as the next prompt. The glyph stays clickable in every case.

## Ctrl sends as Steer, or sends

Hold Ctrl and the primary **Queue message** button reads **Steer message**. In that state:

- **Ctrl+Enter** sends the draft as a steer instead of queueing it. With no session started it presses the normal Send button, so the shortcut works before the first turn.
- **Ctrl+click** on the primary button steers instead of queueing.

Both go through the composer's own ghost Steer button, so the draft is cleared, `@terminal` chips are frozen, and a steer that arrives after the turn ended is queued rather than lost.

The steer redirect only happens when a steer can actually land: a turn is running, the draft has text, it carries no attachments, it is not a slash command, and the composer is not editing a queued prompt. With no steer available, Ctrl+Enter presses the composer's own primary button, which is Send before a session starts. It leaves the draft alone while editing a queued prompt or when the primary button is Stop.

## Install

Requires a Hermes Desktop build from the December 2026 release or later.

Install the pack to get this plugin with the rest: `hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml`. For a standalone desktop-only install, copy `desktop/plugin.js` into `<hermes home>/desktop-plugins/better-prompter/plugin.js`. The app watches that folder and loads a new plugin on the next change tick.

The plugin is on by default. If it was switched off, turn it on under **Capabilities → Plugins**. Pick **Reload window** in the command palette when the app was already open: a new folder is watched, but the running window keeps the composer it booted with.

## Limits

- Desktop only. There is no agent half, and `register()` in `__init__.py` does nothing.
- The Ctrl label needs a send button that draws a text label. In the classic icon-only composer the button has no text, so the label does not change; Ctrl+Enter and Ctrl+click still work.
- The tooltip on the primary button keeps its own text while Ctrl is held; only the label inside the button changes.
- The separate queue icon beside the primary button is untouched: Ctrl+click on it still queues.
- A failed steer is reported by the app, not by this plugin.

## License

[MIT](../../LICENSE)

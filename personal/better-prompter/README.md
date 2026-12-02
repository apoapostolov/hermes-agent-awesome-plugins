# Better Prompter

Two changes to the Hermes Desktop prompt composer: a steer glyph on each queued message, and Shift to send as Steer instead of Queue.

Personal edition. It reaches into the app's own composer and queue DOM, so it sits outside the plugin SDK contract; see [LIMITATIONS.md](LIMITATIONS.md) for every hook it depends on.

## Steer a queued message from its row

Every queued message in the queue drawer carries a step-over glyph in front of its text. Clicking it delivers that entry as a mid-turn steer, without opening the row's hover actions first.

The click is forwarded to the row's own Steer button, so the app still sends the steer request, retires the queue entry, freezes `@terminal` chips and reports a refused steer. While no turn is running there is nothing to steer into, and the glyph is disabled: dimmed, with the reason in its tooltip.

## Shift sends as Steer

Hold Shift and the primary **Queue message** button reads **Steer message**. In that state:

- **Shift+Enter** sends the draft as a steer instead of inserting a newline.
- **Shift+click** on the primary button steers instead of queueing.

Both go through the composer's own ghost Steer button, so the draft is cleared, `@terminal` chips are frozen, and a steer that arrives after the turn ended is queued rather than lost.

The redirect only happens when a steer can actually land: a turn is running, the draft has text, it carries no attachments, it is not a slash command, and the composer is not editing a queued prompt. In every other case Shift+Enter inserts a newline exactly as it did before.

## Install

Requires a Hermes Desktop build from the December 2026 release or later.

This personal edition is not in the plugin pack. Copy `desktop/plugin.js` into `<hermes home>/desktop-plugins/better-prompter/plugin.js`. The app watches that folder and loads a new plugin on the next change tick.

The plugin is on by default. If it was switched off, turn it on under **Capabilities → Plugins**. Pick **Reload window** in the command palette when the app was already open: a new folder is watched, but the running window keeps the composer it booted with.

## Limits

- Desktop only. There is no agent half, and `register()` in `__init__.py` does nothing.
- The Shift label needs a send button that draws a text label. In the classic icon-only composer the button has no text, so only the Shift+Enter and Shift+click redirects apply there.
- The tooltip on the primary button keeps its own text while Shift is held; only the label inside the button changes.
- The separate queue icon beside the primary button is untouched: Shift+click on it still queues.
- A failed steer is reported by the app, not by this plugin.

## License

[MIT](../../LICENSE)

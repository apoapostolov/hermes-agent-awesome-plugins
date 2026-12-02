# Better Prompter

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Better Prompter" />
</div>

A Steer button in the composer, built entirely on the plugin SDK. Apostol Apostolov.

Click **Steer message** while a turn is running and the draft goes into that turn through the app's own `session.steer` request. The draft is cleared only after the steer is accepted; a slash command, an empty draft, a refused steer and an idle session leave the text alone.

This is the catalog edition. It renders in the composer's sanctioned actions area and never reads or writes app-owned markup. The personal edition also adds a steer glyph to queued messages and a Ctrl modifier that turns Queue message into Steer message; those need the app's queue and composer DOM, so they are not in this build.

## What You Can Do

- Send the current draft as a mid-turn steer with one click.
- Keep the draft when there is no live turn or the steer is refused.
- Use the app's own transport, draft clearing and failure reporting through `host.request` and `host.composer`.

## Settings

This plugin has no settings.

## Install

```bash
hermes plugins install https://github.com/apoapostolov/hermes-agent-awesome-plugins/tree/main/public/better-prompter
```

Enable it under Capabilities -> Plugins, then reload the window so the renderer picks it up.

## Requirements / Limits

- Hermes Agent with the Desktop plugin SDK composer actions area.
- No queued-row glyph and no Ctrl+Enter redirect. Those are personal-only because they require app DOM.
- The button is disabled while no turn is running.

## License

[MIT](../../LICENSE)

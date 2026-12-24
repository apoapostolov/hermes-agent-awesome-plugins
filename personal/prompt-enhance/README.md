<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Prompt Enhance</h1>
  <strong>Turn a rough composer draft into the prompt you meant.</strong>
  <p>Enhancers rewrite the draft outside the chat. The library keeps the prompts you reuse.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.3.0-2ea44f" alt="Version 1.3.0" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Prompt Enhance" />
</div>

## What's New in 1.3.0

Prompt Enhance (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) keeps its Enhance and Library buttons on the Send row, immediately left of Voice and Send. The row no longer wraps, and Send stays where it is. The composer error that appeared after the desktop update is gone, and rewriting in a split layout now targets the composer that has focus. The undo, library and model picker are unchanged.

## What You Can Do

- Rewrite the current draft with a saved enhancer. The call runs outside the chat, the composer icon spins while it works, and the result replaces the draft.
- Undo that rewrite back to the previous composer text.
- Keep prompts in folders, reorder them, import the current draft, insert one into the composer, or send one with the draft as context.
- Rename a saved prompt in the edit dialog. A markdown toolbar sits above the body.
- Pick an enhance model for one call. That pick does not write the session model.

## UI Language

The interface follows Hermes's `display.language`: English (`en`) and Simplified Chinese (`zh`) are bundled; other languages fall back to English. The five built-in prompts and the Enhancers folder follow the same setting, and editing them turns them into custom text.

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.21.0 or newer**.

```bash
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/personal/prompt-enhance
```

Enable **Prompt Enhance** under **Capabilities → Plugins**. Reload desktop plugins from **Cmd+K** or **Ctrl+K** on Windows if needed.

## Requirements / Limits

Desktop composer only. Enhancement uses a one-shot model call and does not post into the open chat. Needs a focused composer with text in it. In split layouts the rewrite targets the composer that has focus. Its buttons sit on the Send row, immediately left of Send. The placement is CSS-only, so React keeps ownership of the composer DOM.

## License

[MIT](../../LICENSE)

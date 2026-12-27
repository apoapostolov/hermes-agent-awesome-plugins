<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Provider Quota Status</h1>
  <strong>See provider quota without leaving Hermes.</strong>
  <p>Status-bar used/remaining, multi-account pools, and rotation when a key runs low or hits its reset day.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.7.0-2ea44f" alt="Version 1.7.0" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Provider Quota Status" />
</div>
<div align="center">
  <img src="docs/screenshot-settings.png" width="520" alt="Provider Status settings in Hermes Desktop" />
</div>


## Screenshot

<div align="center">
  <img src="docs/screenshot.png" alt="Providers dialog with quota dots, extra keys, and key rotation" />
</div>

## What You Can Do

- Read used and remaining quota in the status bar for each enabled provider.
- Publish this session's tokens/sec, context occupancy, and the backing provider's remaining quota (or credit balance) as the Discord bot presence. `/pulse` and `hermes session-pulse` report the same numbers. Disable the standalone `discord-presence` plugin while this one is publishing so two bots do not fight over the status.
- When a pet is on screen, one quota line appears in its speech bubble: the active model's remaining balance, or the worst enabled provider if none is active. Near a ceiling it uses a wait tone; at exhaustion it uses an error tone. Turn the bubble off, pick current vs worst, and rewrite the line under Settings → Plugins → Provider Quota Status (the pet settings sit above the Discord ones). Older hosts without the pet door keep the status-bar chips only.
- Keep multiple accounts per provider, reorder them, and set a reset day per key.
- Add custom providers with an editable name, endpoint type and URL, and one or more API keys.
- Delete a key you no longer use with the × on its numbered key row, or delete the whole provider with the title-row trash glyph. Key deletion clears the key library entry and the Hermes `.env` carriers, so a later poll will not bring it back.
- Rotate to the next healthy key when remaining quota hits your threshold or a renewal day passes.
- Start Grok and Codex OAuth from the setup dialog.
- See [DeepSeek's pricing window](https://api-docs.deepseek.com/quick_start/pricing) beside its name, including full-day Chinese public-holiday overrides. The plugin applies official 2025 and 2026 State Council holiday dates; the built-in calendar ends on 2026-12-31.
- The GLM chip shows its peak/off-peak speedometer even when the quota response omits a weekly window. Z.AI lists Coding Plan peak hours as Monday-Friday 14:00-18:00 Singapore time (UTC+8); off-peak use consumes half the standard credit rate. See [Z.AI Coding Plan usage](https://docs.z.ai/devpack/overview).

Supported providers: Tavily, OpenCode Go, DeepSeek, GLM (z.ai), OpenRouter, Grok (xAI), Codex (OpenAI), OpenAI, Anthropic, Groq, Cerebras, Moonshot Kimi (pay-as-you-go balance or Kimi Code membership quota), MiniMax, Google Gemini, Hugging Face, Mistral, and Qwen. Custom providers cover any other endpoint.

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.21.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Enable **Provider Quota Status** under **Capabilities → Plugins**. Open the status-bar gear to configure providers. Never commit real keys.

## Requirements / Limits

Desktop plus gateway. Quota numbers come from each provider's API. Discord presence uses the Discord platform plugin already in Hermes; it is observer-only. OAuth availability, reset behavior, and account limits follow the provider. This plugin manages configured credentials; it does not remove billing or usage caps.

## Claude subscription quota

The Anthropic chip needs no `ANTHROPIC_API_KEY` to show Claude Pro/Max limits.
With no key it reads the session and weekly windows from Hermes'
`agent.account_usage.fetch_account_usage("anthropic", read_only=True)`.
That read is read-only: a quota poll starts no process, refreshes no login and
stores no token. An API key, when present, keeps the original `/v1/models` RPM
probe. The Hermes IDs `claude`, `claude-code`, `claude-subscription` and
`claude-subscription-directsdk-experimental` all map to this chip. A failed read
keeps the last-good quota; only a snapshot that reports no login asks for
authentication.

## License

[MIT](../../LICENSE)

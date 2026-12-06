<!-- markdownlint-disable MD033 -->

<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent">
    <img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" />
  </a>
</div>

<div align="center">

  <h1>Hermes Agent Awesome Plugins</h1>

  <p>Plugins for Hermes Desktop: provider limits, long sessions, feeds, memory, the Windows desktop itself, and the agent's habit of doing everything in one thread. Twenty-seven plugins, twenty-five with a public edition.</p>

  <p>
    <a href="#readme"><img src="https://img.shields.io/badge/Type-Plugin%20pack-555" alt="Type: Plugin pack"></a>
    <a href="https://github.com/apoapostolov/hermes-agent-awesome-plugins"><img src="https://img.shields.io/badge/Language-Python%20%2B%20JavaScript-555" alt="Language: Python and JavaScript"></a>
    <a href="https://github.com/apoapostolov/hermes-agent-awesome-plugins/releases"><img src="https://img.shields.io/badge/Pack-1.27.51-blue" alt="Pack: 1.27.51"></a>
    <a href="https://github.com/apoapostolov/hermes-agent-awesome-plugins/releases"><img src="https://img.shields.io/badge/Last%20release-2026--12--05-blue" alt="Last release: 2026-12-05"></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-green" alt="License: MIT"></a>
  </p>

</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Hermes Agent Awesome Plugins" />
</div>

## Latest plugin update
**Next Steps 1.2.0** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) can draw a **Proceed** chip when a reply leaves work waiting on a bare yes, with a smaller **Request Alternative** beside it. A decision classifier makes the call, so a completed report or a reply that already offers chips stays as it was. Install the pack for personal, or install `public/hermes-next-steps` by URL, then reload the window. It also grills a vague request or a plan with open decisions: up to ten questions on a dim ten-segment rail, with Back, Next and Skip, and one Send that carries every answer or skipped marker. The multi-step interview is off by default and needs the Multi-Step Grill Interviws setting. The rail now uses ten opaque numbered circles on a fixed block with a transform-driven connector and arrows on both sides. Choice questions carry up to eight answers, and `/grill-me` loads a bundled interview skill and starts the rail at once.

**Voice Gate 1.4.6** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) protects only real Markdown tables from the em-dash scan. A table needs its delimiter row, with or without outer pipes, before its cells are masked; a lone line with pipes stays prose and still gets a finding. Install `public/voice-gate` by URL, or the personal edition from your own source, then reload the window.

**Provider Status 1.6.11** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) shows Claude Pro/Max session and weekly quota on the Anthropic chip without an API key in the personal edition, using Hermes' read-only account usage snapshot. A quota poll starts no process, refreshes no login and stores no token. Both editions label the chip Claude, map the `claude`, `claude-code`, `claude-subscription` and `claude-subscription-directsdk-experimental` Hermes IDs to it, and keep parallel quota-cache writes from dropping another provider's entry. The listed edition keeps its API-key probe. Install the pack for personal, or install `public/provider-status` by URL, then reload the window.

**Better Prompter 1.0.1** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) adds a steer glyph in front of every queued message and makes Ctrl the steer modifier. Hold Ctrl and the primary Queue message button reads Steer message; Ctrl+Enter and Ctrl+click send the draft as a steer while a turn runs. Ctrl+Enter now presses the normal Send button when no session has started, so the shortcut works from the first prompt. When no turn is running the queued-row glyph sends that message now. The listed edition keeps its SDK-only Steer button; the personal glyph and Ctrl redirects still reach into app markup. Install the pack for personal, or install `public/better-prompter` by URL, then reload the window.

**Sidebar Manager 1.1.2** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) is the new display name for Sidebar Manager; the plugin id stays `sidebar-manager`, so installs, settings and saved layouts keep working. In edit mode, dashed frames around device and agent headings now have the same width, sit above the headings and thicken on hover, and disappear when you leave edit mode. Hidden sections with a notification stay visible until the badge clears or you move to another page, then hide again. Two off-by-default settings in **Plugins & Skills** surface hidden rows that have notifications and open the catalog on Installed. This patch keeps rail icons bright after leaving edit mode, keeps pinned sessions out of bulk archive and delete, and puts new sessions above age captions. Install the pack for personal, or install `public/sidebar-manager` by URL, then toggle the plugin off and on once.

**Prompt Enhance 1.3.0** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) keeps its Enhance and Library buttons on the Send row, immediately left of Voice and Send, so the row no longer wraps and Send stays where it is. The red composer error seen after the desktop update is gone, and in split layouts rewriting now targets the composer that has focus.

**Better Session Appearance 1.3.1** (**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) keeps Auto Rules usable while the appearance menu is open. The side panel no longer inherits the menu's disabled pointer events, so rules can be edited and removed again; the status-dot panel and its confirmation dialog stay clickable too. The listed edition keeps its SDK-only surface and takes the same version number. Install the pack and reload the window.

---

**Hermes Jev Routing 1.1.4** lets you set the endpoint and the JEV model in the plugin settings. Both values were already read from the routing JSON for every routing decision, but the settings form had no field for either, so changing one meant editing the file. Set either one and it takes precedence over the routing JSON value for live routing decisions and for the route and why diagnostics; a set endpoint also wins over the endpoint environment variable, while the API key source stays the same. Leave a setting unset and the routing JSON value keeps working as before, and clearing one now restores that value instead of keeping the last override. Each routing decision reads its own copy of the overrides, so overlapping calls cannot change one another. Chains, model rows and scores stay in the routing JSON; only these two knobs gain settings, with no new dependency and no change to the renderer. Both editions carry the change. Update the plugin and restart the backend once.

**RSS Reader 1.2.3** refreshes feeds again on setups whose DNS maps every site to a placeholder address, such as Clash, V2Ray or mihomo in fake-ip mode. Those feeds failed at the address check before a request was sent. Set `RSS_READER_FAKEIP_COMPAT` to `1`, `true`, `yes` or `on`; the setting is off by default and only skips the rejection when every address in the resolved IPv4 set sits inside 198.18.0.0/15. Real private addresses, mixed address sets and typed-in private URLs stay refused, and one warning is logged per refresh when the skip applies, including across redirect hops. Both editions carry the change. Update the plugin and restart the backend once.

Restart Hermes Desktop after updating; the Python and desktop halves do not reload in place.

## In the app

These are captures from the running app of the parts that only make sense in place: the providers dialog, the reader, the memory review queue, skills presets, the session list, the turn meter and the composer queue. Ten plugins carry one; the settings for every plugin that has a settings page live under Settings, Plugins, and each plugin README shows its own.

<div align="center">
<table>
  <tr>
    <td align="center" valign="top" width="33%"><a href="personal/provider-status"><img src="personal/provider-status/docs/screenshot.png" width="260" alt="Provider Status providers dialog with quota dots, extra keys and key rotation" /></a><br /><sub><a href="personal/provider-status"><strong>Provider Status</strong></a><br />The providers dialog: quota dots, extra keys, rotation</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/rss-reader"><img src="personal/rss-reader/docs/screenshot.png" width="260" alt="RSS Reader three-column layout with folders, article list and reader pane" /></a><br /><sub><a href="personal/rss-reader"><strong>RSS Reader</strong></a><br />Three columns: folders, article list, reader pane</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/memory-review"><img src="personal/memory-review/docs/screenshot.png" width="260" alt="Memory Review dialog with staged writes, All selected, Reject and Approve" /></a><br /><sub><a href="personal/memory-review"><strong>Memory Review</strong></a><br />Staged memory writes waiting for Approve or Reject</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><a href="personal/better-capabilities"><img src="personal/better-capabilities/docs/screenshot-presets.png" width="260" alt="Skills presets dialog listing a saved All On preset above the capabilities list" /></a><br /><sub><a href="personal/better-capabilities"><strong>Better Capabilities</strong></a><br />Skills presets saved from the current on/off set</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/better-session-appearance"><img src="personal/better-session-appearance/docs/screenshot.png" width="260" alt="Better Session Appearance color picker, Bold Session, icon grid and Auto Rules" /></a><br /><sub><a href="personal/better-session-appearance"><strong>Better Session Appearance</strong></a><br />Color picker, icon grid and Auto Rules</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/iteration-budget-meter"><img src="personal/iteration-budget-meter/docs/iteration-budget-meter.png" width="260" alt="Iteration Budget Meter showing per-turn usage and request statistics" /></a><br /><sub><a href="personal/iteration-budget-meter"><strong>Iteration Budget Meter</strong></a><br />Per-turn usage and request statistics</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><a href="personal/hermes-next-steps"><img src="personal/hermes-next-steps/docs/screenshot.png" width="260" alt="Next Steps row under a reply with unanswered options carried forward, age labels, a dismiss cross and Clean Old Proposals" /></a><br /><sub><a href="personal/hermes-next-steps"><strong>Next Steps</strong></a><br />Unanswered options carried under a later reply</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/radio-plus"><img src="personal/radio-plus/docs/screenshot-tags.png" width="260" alt="Radio Plus station picker with country:uk typed in the search field, the All, Popular, Shoutcast and TuneIn chips, UK stations and the transport row" /></a><br /><sub><a href="personal/radio-plus"><strong>Radio Plus</strong></a><br />Listen to your own radios, search by country or genre.</sub></td>
    <td align="center" valign="top" width="33%"><a href="personal/queue-container-fix"><img src="personal/queue-container-fix/docs/screenshot.png" width="260" alt="Two queued prompts above the composer, controls drawn at the start of the long row and the short row starting at the left margin" /></a><br /><sub><a href="personal/queue-container-fix"><strong>Queue Container Fix</strong></a><br />Queued prompt controls at the start of the line</sub></td>
  </tr>
  <tr>
    <td align="center" valign="top" width="33%"><a href="personal/catalog-redesign"><img src="personal/catalog-redesign/docs/screenshot.png" width="260" alt="Catalog list on the left with the detail panel open on a plugin whose hero image fills the panel header" /></a><br /><sub><a href="personal/catalog-redesign"><strong>Catalog Redesign</strong></a><br />Four kinds in one list, panel open on a hero</sub></td>
  </tr>
</table>
</div>

## Personal and public

This repository keeps two trees.

**[personal/](personal/README.md)** is the full-featured edition I run. These builds may reach into Hermes Desktop internals: app DOM, persisted app keys, raw bridge calls. A Desktop update can break them. They sit outside the plugin SDK contract, so install them only if you accept that risk. The pack pins this tree.

**[public/](public/README.md)** is the catalog edition. These builds stay inside the Hermes plugin SDK (`ctx.register*`, `host.state` / `host.request`, `ctx.storage`, `ctx.rest`) so they can be listed. When Desktop has no hook yet, the public copy drops that surface. All but Queue Container Fix have one, because that plugin is entirely a restyle of app markup.

```bash
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/personal/<id>
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/public/<id>
```

The pack command in [Install](#install) pulls `personal/<id>`.

Agent rules for these trees live in [AGENTS.md](AGENTS.md). Catalog blockers for the personal editions live in each plugin's `LIMITATIONS.md`.

## What's in the Pack

Each row links the personal edition you get from the pack, plus the public catalog edition where one exists.

Twenty-one plugins are pinned in `hermes-pack.yaml` (pack version 1.27.51). Six plugins in the repo are not in the pack: **better-capabilities**, **byparr-mcp**, **byparr-tools**, **prompt-enhance**, **queue-container-fix**, and **voice-gate**. Install any of them separately. The pack pins the personal tree for those twenty-one.

### Status Bar

| Plugin | What you get |
| --- | --- |
| [Provider Status](personal/provider-status/README.md) · [public](public/provider-status/README.md) | Status-bar quota used/remaining. DeepSeek and GLM peak/off-peak gauges with countdowns. Multi-account. Rotate on low quota or reset day. Grok/Codex OAuth. Providers: Tavily, OpenCode Go, DeepSeek, GLM (z.ai), OpenRouter, Grok (xAI), Codex (OpenAI), OpenAI, Anthropic (Claude), Groq, Cerebras, Moonshot Kimi, MiniMax, Google Gemini, Hugging Face, Mistral, Qwen. Kimi Code membership keys report their coding quota. Personal edition reads Claude Pro/Max quota without an API key. |
| [Iteration Budget Meter](personal/iteration-budget-meter/README.md) · [public](public/iteration-budget-meter/README.md) | Per-turn N/budget while work runs. Hover and click for request stats. |
| [Reasoning Switch](personal/reasoning-switch/README.md) · [public](public/reasoning-switch/README.md) | Cycle reasoning effort from the status bar, with colors and per-level prompt demote. |
| [Radio Plus](personal/radio-plus/README.md) · [public](public/radio-plus/README.md) | Live radio with a station list you own: edit a name and a stream address, add any stream, search Radio Browser, its popular list, the Shoutcast directory and TuneIn, see the track the stream announces, play HLS through a bundled hls.js (personal edition), and read why a station failed. An extended edition of the bundled Radio plugin. |

### Tools and Memory

| Plugin | What you get |
| --- | --- |
| [Intelligent Tool Break](personal/intelligent-tool-break/README.md) · [public](public/intelligent-tool-break/README.md) | `/break`, `/break {msg}`, and `/again`. Desktop strip. Turn stays alive. |
| [Vercel Agent Desktop Support](personal/vercel-agent-desktop-support/README.md) · [public](public/vercel-agent-desktop-support/README.md) | Operate Windows apps through the accessibility tree: click, fill, select, toggle, scroll, key combos, windows, clipboard. Headless by default, so it never takes focus or the cursor. **Windows only.** |
| [Memory Review](personal/memory-review/README.md) · [public](public/memory-review/README.md) | Checkbox staged memory writes. Approve or reject from a dialog. |
| [CDP Manager](personal/cdp-manager/README.md) · [public](public/cdp-manager/README.md) | Launch, stop, and recheck local Chrome CDP ports from the status bar, with a profile per port and one port a backend supervisor keeps alive. The `cdp` tool does the same from chat and repairs a Chrome profile-picker launch. |
| [Delegation Nudge](personal/delegation-nudge/README.md) · [public](public/hermes-delegation-nudge/README.md) | A live reminder when a turn keeps working inline: past ten tool results with no dispatch, the model gets one note naming the routes it would use, read from the configured model map with provider, model and price, and a second note at twenty-five results naming the bill. It asks the turn to dispatch or say why not, so a decline is recorded instead of silently taken. Silent in subagents, silent after a dispatch, two notes per turn at most. |
| [Jev Routing](personal/hermes-jev-routing/README.md) · [public](public/hermes-jev-routing/README.md) | Per-turn model routing from TypeSafe Jev. The listed edition rewrites the model and the reasoning level on the request the turn is already bound to, and reports a pick on another provider rather than sending it; the personal edition moves the live session and also reads the provider catalogue, Codex quota and private pricing. |
| [Byparr Tools](personal/byparr-tools/README.md) · [public](public/byparr-tools/README.md) | Call a FlareSolverr-compatible solver from Hermes: fetch solved HTML, bridge challenge cookies into a browser over CDP, extract structured data, and check solver health. **Not in the pack; install separately.** |
| [Byparr MCP](personal/byparr-mcp/README.md) · [public](public/byparr-mcp/README.md) | Expose a FlareSolverr-compatible solver as MCP tools for Codex, mcporter, and other MCP clients. **Not in the pack; install separately.** |

### Capabilities and catalog

| Plugin | What you get |
| --- | --- |
| [Catalog Redesign](personal/catalog-redesign/README.md) · [public](public/catalog-redesign/README.md) | One wide row per skill, plugin, connector and tool, with a hover preview, real artwork from the catalog or the plugin's own folder, and a detail panel that carries the hero image, a section rail and the on/off switch. Switches on plugins, skills, toolsets and connectors. Leaves the native Capabilities page alone. |
| [Better Capabilities](personal/better-capabilities/README.md) · [public](public/better-capabilities/README.md) | Delete and package skills, browse skill files, and save on/off presets for skills, toolsets, and agent plugins. **Not in the pack; install separately.** |

### Sessions and Sidebar

| Plugin | What you get |
| --- | --- |
| [Better Session Appearance](personal/better-session-appearance/README.md) · [public](public/better-session-appearance/README.md) | Idle color and icons: one for the idle dot, or one for each of the six status dots. A settings switch lets the in-progress dots wear the session color. Auto Rules by title keywords; status icons line up with the session name. |
| [Hermes Desktop Zen](personal/sidebar-manager/README.md) · [public](public/sidebar-manager/README.md) | Hide and reorder sidebar rows, manage agents and projects, group sessions by age, surface hidden rows with notifications and open catalogs on Installed. |
| [Drag to Pin Session](personal/drag-to-pin-session/README.md) · [public](public/drag-to-pin-session/README.md) | Drag pin/unpin with lasting order. |
| [Session Retitler](personal/sessionretitler/README.md) · [public](public/sessionretitler/README.md) | Retitles the session every N titleable user messages, from the latest exchanges. A title you set yourself is never touched. |
| [Scroll on Switch](personal/scroll-on-switch/README.md) · [public](public/scroll-on-switch/README.md) | Snap to bottom on session switch. Does not fight streaming. |

### Composer

| Plugin | What you get |
| --- | --- |
| [Opaque Composer](personal/opaque-composer/README.md) · [public](public/opaque-composer/README.md) | Solid composer while the transcript scrolls behind it. |
| [Better Prompter](personal/better-prompter/README.md) | A steer glyph in front of every queued message, and Ctrl+Enter or Ctrl+click sending the draft as Steer while a turn runs; Ctrl+Enter sends normally before a session starts. Personal only: it reaches into app markup. |
| [Queue Container Fix](personal/queue-container-fix/README.md) | Moves a queued prompt's expand, edit, steer and send controls from the end of the row to the start of its first line, visible without hovering. Personal only: it restyles app markup. |
| [Next Steps](personal/hermes-next-steps/README.md) · [public](public/hermes-next-steps/README.md) | Clickable next steps under a reply: tick several and one send delivers them together, a directive-only answer form puts a reply field beside each question and sends numbered answers back, a small Steer button sends the picks into a running turn instead of queueing them, a Recommended tag on the options worth taking now, an amber RISKY pill on the ones that could damage something, a dim second line where a label alone would misread, and carried-forward options from earlier replies, and a classifier-gated Proceed chip with a smaller Request Alternative when a reply leaves work to confirm. An adversarial interview, off by default behind the Multi-Step Grill Interviws setting, puts up to ten choice or open questions behind a ten-segment rail, with up to eight answers per choice and a bundled `/grill-me` skill, and sends every answer in one final message. The personal edition animates the chip border while a reply works and jumps back to the reply that offered a carried option. |
| [Prompt Enhance](personal/prompt-enhance/README.md) · [public](public/prompt-enhance/README.md) | Rewrite a composer draft from a saved prompt library and put the finished prompt back in the field. Its buttons stay on the Send row beside Send. **Not in the pack; enable separately.** |

### Writing

| Plugin | What you get |
| --- | --- |
| [Voice Gate](personal/voice-gate/README.md) · [public](public/voice-gate/README.md) | Reviews changed prose with 75 mechanical families and optional model review against all 110 humanizer patterns. Protects source material, limits revision requests to two opportunities, and supports Vale from an executable you approved, file exceptions, writing contexts, and a grouped settings page. Personal also loads approved writing profiles, drafts profiles from curated samples, and records bounded local diagnostics. **Not in the pack; install separately.** |

### Reading and posting

| Plugin | What you get |
| --- | --- |
| [RSS Reader](personal/rss-reader/README.md) · [public](public/rss-reader/README.md) | Three-column reader. Folders, mute/search, capture. Optional Hermes tools and ticker. |
| [Reddit](personal/reddit/README.md) · [public](public/reddit/README.md) | Account access, a searchable local save library with source summaries and notes, a Desktop browser, background cleanup and 22 reading/management tools. Standalone release; catalog admission is blocked by missing host OAuth transport. |

The six plugins not in the pack are **better-capabilities**, **byparr-mcp**, **byparr-tools**, **prompt-enhance**, **queue-container-fix**, and **voice-gate**. Everything else in the tables above is pinned by the pack.

Retired and on-hold plugins live in [RETIRED.md](RETIRED.md).

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.21.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Each plugin keeps its own capability consent. Packs do not bulk-grant. Secrets stay `requires_env` and are never embedded in the pack.

Verify:

```bash
hermes plugins list
hermes plugins pack show https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

For a single plugin, follow that plugin's README. For **prompt-enhance**, use its README because the pack does not install it.

## How It Works

`hermes-pack.yaml` pins each pack entry to `repo` + `subdir` + an exact 40-character commit. Hermes expands those into ordinary plugin installs. What you get matches the pinned SHAs, not whichever tip happens to be on `main` that day.

Most plugins are desktop-only. Check the individual README for platform and surface limits.

## Requirements and Limits

- Hermes Agent **0.21.0 or newer** for shareable plugin packs.
- Windows, macOS, or Linux for the pack itself.
- Individual plugins may need a narrower desktop surface or a full Desktop quit/reopen after first install.
- Provider services keep their own usage limits and costs.

This is an independent community project. It does not change Hermes Agent core, bulk-grant capabilities, or silently send plugin data elsewhere. Per-plugin data handling is in each README.

## Documentation

- [Personal editions](personal/README.md)
- [Public editions](public/README.md)
- [AGENTS.md](AGENTS.md): personal/public backport and version rules
- [Better Capabilities](personal/better-capabilities/README.md) (not in the pack)
- [Better Prompter](personal/better-prompter/README.md)
- [Better Session Appearance](personal/better-session-appearance/README.md)
- [Byparr MCP](personal/byparr-mcp/README.md) (not in the pack)
- [Byparr Tools](personal/byparr-tools/README.md) (not in the pack)
- [Catalog Redesign](personal/catalog-redesign/README.md)
- [CDP Manager](personal/cdp-manager/README.md)
- [Delegation Nudge](personal/delegation-nudge/README.md) · [public edition](public/hermes-delegation-nudge/README.md)
- [Drag to Pin Session](personal/drag-to-pin-session/README.md)
- [Intelligent Tool Break](personal/intelligent-tool-break/README.md)
- [Iteration Budget Meter](personal/iteration-budget-meter/README.md)
- [Jev Routing](personal/hermes-jev-routing/README.md)
- [Memory Review](personal/memory-review/README.md)
- [Next Steps](personal/hermes-next-steps/README.md)
- [Opaque Composer](personal/opaque-composer/README.md)
- [Prompt Enhance](personal/prompt-enhance/README.md) (not in the pack)
- [Provider Status](personal/provider-status/README.md)
- [Queue Container Fix](personal/queue-container-fix/README.md) (not in the pack)
- [Radio Plus](personal/radio-plus/README.md)
- [Reasoning Switch](personal/reasoning-switch/README.md)
- [Reddit](personal/reddit/README.md)
- [RSS Reader](personal/rss-reader/README.md)
- [Scroll on Switch](personal/scroll-on-switch/README.md)
- [Session Retitler](personal/sessionretitler/README.md)
- [Hermes Desktop Zen](personal/sidebar-manager/README.md)
- [Vercel Agent Desktop Support](personal/vercel-agent-desktop-support/README.md)
- [Voice Gate](personal/voice-gate/README.md) (not in the pack)

## Support

Report problems or follow releases through [@ApoMakesMods](https://x.com/ApoMakesMods) on X.

## License

[MIT](LICENSE) © Apostol Apostolov

This is an independent community project. It is not affiliated with, endorsed by, sponsored by, or officially associated with Nous Research or Hermes Agent. Hermes, Hermes Agent, and Nous Research are names and marks belonging to their respective owners.

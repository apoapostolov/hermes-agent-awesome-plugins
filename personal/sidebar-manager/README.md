<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Hermes Desktop Zen</h1>
  <strong>Hide and reorder sidebar nav and session sections.</strong>
  <p>Edit mode from a dim glyph next to New session. Drag grips to reorder; click rows to hide.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.1.2-blue" alt="Version 1.1.2" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Hermes Desktop Zen" />
</div>

## What You Can Do

- Open the app's right-click menu and select **Customize Tabs** near Hide Chats, or click the dim list icon after Search chats. Pressing Escape or clicking the icon again exits edit mode.
- You can turn rail icons on or off. Notifications and System can be hidden as well; Settings is the only rail icon that stays.
- In edit mode, the Agents heading toggles the whole section. Below it, devices, agents, projects and Show more each have their own click zone, so you can hide one without hiding its parent.
- The Hermes Desktop Zen settings page has a list glyph, matching the other plugin pages under Settings ▸ Plugins.
- In Hermes Desktop Zen settings, **This Device always on top** keeps This device first in the Agents section, even if its name would sort later.
- In Hermes Desktop Zen settings, **Bracket Sessions by Age** restores the classic desktop date captions in the old small full-caps style with a hairline: Earlier today, Yesterday, 2 days ago, 3 days ago, This week, Last week, This month, Last month and Older. Click a caption to collapse its sessions.
- In Hermes Desktop Zen settings, **Minimize Brackets on Launch** starts every date bracket closed when the desktop client opens. It takes effect on the next launch and needs Bracket Sessions by Age to be on.
- Under **Plugins & Skills**, **Show Installed by Default** opens the Plugins or Skills catalog on its Installed facet. It is off by default and does not change the filter you choose after the page opens.
- In the right-click menu on a device and under **Channels** in an agent's kebab menu, **Discord**, **Telegram** and **Crons** are checked by default. Both menus use the same rows. Unchecking one hides those sessions only at that level; a device setting does not change agents, and an agent setting does not change its device.
- In an agent's kebab menu, red **Archive All Sessions** and **Delete All Sessions** act only on sessions still visible for that agent. The confirmation dialog shows the count and states that pinned sessions, hidden channels and rows hidden from the chat list are excluded, while sessions inside closed age brackets are included. The portal pinned shelf is excluded even when its header uses the current markup.
- Date brackets recalculate when a project folder opens. New sessions join the correct caption and move above the age dividers, and a closed caption stays closed.
- Dotted edit borders appear above controls and thicken by one pixel on hover.
- Drag the grip to reorder with a live gap, as in the released build. A grab that never moves isn't saved. Agents can be hidden and shown in edit mode; Settings stays protected. Dimmed buttons use an explicit muted colour with a short transition, so the Agents row visibly changes shade when toggled; shown rows use the bright active ink both inside and outside edit mode, so a restored Kanban icon does not go dim when you leave edit mode. Outside edit mode, a hidden row surfaced by a notification keeps that same bright ink instead of falling back to the dimmer default. Order and hidden choices persist across reloads.
## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.21.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Or install just this plugin:

```bash
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/personal/sidebar-manager
```

Enable **Hermes Desktop Zen** under **Capabilities → Plugins**, then toggle it off and on once so the desktop loader picks it up.

## Requirements / Limits

Desktop-only. No gateway or Python runtime required.

## License

[MIT](../../LICENSE)

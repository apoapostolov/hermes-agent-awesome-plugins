<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Better Session Appearance</h1>
  <strong>Make session names easier to scan.</strong>
  <p>Idle color and icons — for idle rows and every status dot — plus Auto Rules that match title keywords.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.3.0-2ea44f" alt="Version 1.3.0" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Better Session Appearance" />
</div>
<div align="center">
  <img src="docs/screenshot-settings.png" width="520" alt="Better Session Appearance settings in Hermes Desktop" />
</div>


## Screenshot

<div align="center">
  <img src="docs/screenshot.png" alt="Better Session Appearance color picker, icon grid, and Auto Rules" />
</div>

## What's New in 1.3.0

(**UPDATED TO HERMES AGENT DESKTOP DEC-2026 RELEASE**) Better Session Appearance now follows the redesigned desktop shell. The Appearance entry in the right-click menu uses the same text size and spacing as the other options, and Auto Rules opens beside the menu instead of inside it. Session icons and plain status dots share one centre line, and every session name starts in the same column. The Bold Session option is hidden because the new client already renders titles in bold. Status dots, colors and Auto Rules keep working as before.

## What You Can Do

- Color the session title for idle rows. Lightness adjusts for light and dark themes so one hue stays readable. In the redesigned sidebar the same color, bold and icon follow the portal session rows. The icon picker opens inside the row's right-click Appearance submenu with the same row styling as the app's own menu options.
- Icons are keyed to the row you right-clicked, so they stay with that session. Rows with an icon keep a 1-2px gap on either side of it, every session name starts at the same column, and plain status dots sit on the same centre line as the icons. The Bold Session control is hidden: the redesigned title already renders at weight 700, so a toggle cannot show a change.
- Pick an idle icon from the Codicon set (search included).
- Give each status dot its own icon: **Status Dots** opens a panel beside the Appearance menu, outside the submenu and without a scrollbar in it, one state is selected at a time, and the icon grid below it edits that state. An icon takes the session's own color when the session has one; a session with no color keeps the app's state color, so amber still reads as "answer me". Suggest fills the six with a starting set; Clear returns them to plain dots.
- Save Auto Rules: color, bold, and icon keyed to title keywords (comma or space; all words must match; case-insensitive). Future sessions that match pick up that look. Edit or remove rules from the list.
- **In-Progress Status Dots use Session Color** is a switch on the plugin's own page in Settings ▸ Plugins. It is off by default, so working, needs input, stalled and unread keep the app's blue, amber and green. Turn it on and those four dots take the color set for that session instead; the icon shape still carries the state, and background and draft dots follow the session color either way.

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.21.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Enable **Better Session Appearance** under **Capabilities → Plugins**.

## Requirements / Limits

Desktop-only. Appearance applies to idle session rows, and status icons replace the dot only while a session is in that state. Hermes still owns which state a session is in, and its colors.

## License

[MIT](../../LICENSE)

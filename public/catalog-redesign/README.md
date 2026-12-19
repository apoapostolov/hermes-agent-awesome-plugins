<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Catalog Redesign</h1>
  <strong>One page for skills, plugins, connectors and tools.</strong>
  <p>A wide catalog with one row per item, a hover preview, and a detail panel that carries the artwork.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.0.22-2ea44f" alt="Version 1.0.22" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Catalog Redesign" />
</div>

## Screenshot

<div align="center">
  <img src="docs/screenshot.png" alt="Catalog list on the left with the detail panel open on a plugin whose hero image fills the panel header" />
</div>

The catalog in the plugins view, with the panel open on a plugin that ships a hero image. The panel's header is that image; the plugin's own thumbnail sits beside its name underneath.

## What You Can Do

- Browse four kinds on one page. Plugins, Skills, Connectors and Tools switch with one control, and each kind keeps its own filters, its own search and its own count. Skills carry a third state: **Installed**, **Archive** and **Catalog**, because a skill the curator retired sits in `skills/.archive`, neither loading nor gone. The skill switch is that state: switching a skill off moves it into the archive, switching an archived skill on brings it back, and both directions work from the row and from the panel header. An archived skill also restores from **Restore skill** in its panel.
- Read a row instead of a card. A row is a thumbnail, the name with its description, and a **Tags** column: an item's own tags for skills, connectors and tools, the normalized short name for a plugin, all under the same heading. Columns hold their position down the list, so the third column lines up as a column rather than a caption.
- See artwork, not initials. A plugin in the catalog borrows the catalog's hero image. An installed plugin outside the catalog shows an image its own folder already carries when one is named `icon`, `logo`, `banner`, `hero`, `cover`, `thumbnail`, `preview` or `art` with a `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif` or `.svg` extension, up to 300 KB, in the plugin folder or its `assets`, `static`, `images`, `img`, `docs`, `media` or `desktop` subfolder; nothing is fetched for it. A plugin with neither keeps its initials. Local artwork needs the Python half running.
- Preview without clicking. Resting on a row for 240 milliseconds opens a card under it with the hero image as a 16:9 band, the description, provider, version, stars and what the item includes. Near the bottom edge the card flips above the row, and it never takes the pointer.
- Open the full record. Clicking a row slides in a panel at 380 to 462px with the hero image across its top, a metadata list, and only the sections that kind has: Overview, Capabilities, Install and Actions for a plugin; Overview, Install and Actions for a skill; Connection for a connector; Tools for a toolset.
- Reach any section from the rail. A 44px icon rail sits on the panel's left edge, and hovering it opens a labelled sheet over the panel. Each icon is also a plain click target.
- Read the online catalog, not a local list. The Catalog filter shows the same published snapshots the native Capabilities page reads: 2,380 plugins and about 104,000 skills, ranked once and served a page at a time, with the total in the header. Reaching the end of the list fetches the next page by itself, and **Load more** is there for anyone who prefers a button.
- Turn things on and off where you read them. Plugins, skills and toolsets carry a switch on the row and in the panel header. A switched-off item is dimmed rather than hidden, and the switch flips at once and flips back if the backend refuses. Connectors show their state here and are switched from the native Connectors tab; the personal edition carries that switch as well.
- Keep the native page. The plugin adds its own route, sidebar row and palette entry, and never touches the Capabilities row; **Open in native Capabilities** in each panel is the hop between the two.

## Settings

Open the page's gear or **Settings, Plugins, Catalog Redesign**.

<div align="center">
  <img src="docs/screenshot-settings.png" width="720" alt="Page settings card with Always show installed and the header order control" />
</div>

| Setting | Default | What it does |
| --- | --- | --- |
| Always show installed | on | Entering a kind opens on Installed instead of the catalog. |
| Header order | Plugins, Skills, Connectors, Tools | The order of the kind selector in the header, moved left and right per kind. |

## How it works

The plugin has two halves. The renderer draws the page, the hover card and the panel, and registers its own route, sidebar row and palette command. The Python half answers this plugin's own namespace: the two published catalogs, the skills archive (list, archive and restore), the artwork found in each installed plugin's folder, the **Update all** job and a health probe. There is no connector switch here, for the reason `LIMITATIONS.md` gives.

The catalogs come from `nousresearch.github.io/hermes-agent/docs/api`: `plugins.json` and `skills.json`, the same snapshots the native page fetches whole. Pulling 66 MB of skills into a renderer on every window is a cost this page does not pay, so the Python half downloads a snapshot once, keeps the projected rows for thirty minutes, and returns one page of 150. A query runs over that whole snapshot on the server side, which is why search matches rows a reader has not scrolled to yet.

The list paints in two tiers. `plugins.list` answers in milliseconds from the in-memory manager, so rows and the header count appear at once, and `plugins.manage list` follows in the background to add descriptions, sources, update flags and desktop-half facts. A slow detail scan never blanks a painted list, and a snapshot of the last scan lets the next window paint before the scan starts.

Rows, caches and archive actions follow the host and profile selected in Hermes Desktop. Changing either clears the page's cached rows and drops the open panel; the stored install scan is keyed by host and profile, and each profile-bound route carries the selected profile so the backend declines a request naming another profile than the home it serves.

## What It Reads and Writes

Read this before installing.

- **Network.** The Catalog filters fetch the two published Hermes snapshots from `nousresearch.github.io/hermes-agent/docs/api` (`plugins.json` and `skills.json`). The catalog view sends no other request off the machine, and the installed and archive views need no network. Plugin installs and updates download from the source the Hermes plugin manager uses.
- **Catalog cache.** The Python half writes each fetched snapshot to `<Hermes home>/cache/hermes-catalog-redesign/plugins.json` and `skills.json` under the profile it serves, so an offline window paints the last good catalog.
- **Plugin settings and scan.** The page keeps its two settings and the last installed-plugin scan in the plugin's own `ctx.storage` namespace: `settings.v1` and `installed.v1:<host>::<profile>`, keyed by the selected host and profile.
- **Skill archive.** Archiving a skill moves its folder from `<Hermes home>/skills/<name>` to `<Hermes home>/skills/.archive/<name>`; a name already in the archive gets a timestamp suffix. Restoring moves it back. Nothing is deleted and no registry is edited.
- **Switches, installs and updates.** Plugin, skill and toolset controls call the Hermes gateway's own `plugins.manage`, `skills.manage`, `host.skills` and `host.toolsets` doors, the same actions the native Capabilities page performs and with the same effects on the profile it serves.
- **Update all.** The **Update all** button starts `hermes plugins update <name>` once per installed plugin it listed with an update available, and polls the job's status until it ends.
- **Public edition.** There is no connector switch here and nothing in this edition writes `config.yaml`. The personal edition keeps that switch, which writes one MCP server's `enabled` flag through the guarded config write the app's Connectors tab uses.
- **Profile binding.** Every request for profile-local state carries the selected profile. The backend serves the profile home it is bound to and answers 409 instead of reading or moving files when a request names a different profile. Changing the profile or host in Hermes Desktop clears the cached rows and drops the open panel.

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.22.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Or this plugin alone:

```bash
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/public/catalog-redesign
```

Enable **Catalog Redesign** under **Capabilities, Plugins**, then `Ctrl+K` and **Reload window** so the renderer half loads. Restart the app once so the gateway mounts the plugin routes; until then the page shows rows from the installed list and no catalog.

The page needs Hermes 0.22.0 or newer for `ctx.registerSettingsPage` and the `Switch` control.

## Requirements / Limits

The page is not virtualized: it renders 150 rows at a time and adds the next page when you reach the end, on purpose, to avoid a virtualization dependency. A catalog page needs the network the first time in a thirty-minute window; after that the gateway answers from the snapshot it already parsed, and a disk copy keeps the last good catalog for an offline window. The installed and archive views need no network at all. Hosted connectors are not listed, because their state lives in the app's own store rather than behind an SDK door. The switch covers the agent half of a package, which is what the app follows when it materializes a desktop half; a desktop-only plugin still needs **Capabilities, Plugins** for its interface half. Connectors are read here and switched in the native tab, because enabling one needs a guarded config write the SDK does not expose. The archive routes and the local artwork scan act only on the Hermes home of the profile the backend serves and refuse a request naming another profile; `LIMITATIONS.md` has the details.

This public edition drops the connector switch and nothing else. The page, the hover card and the panel are drawn from the plugin SDK (`ctx.register*`, `ctx.storage`, `ctx.rest`, `host.state`, `host.request`) and read no app markup.

## License

[MIT](../../LICENSE)

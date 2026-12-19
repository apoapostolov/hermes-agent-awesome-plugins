# Limitations

The limits below are what the page does not do, and what an update needs. The personal and public trees are the same build with one surface cut: the connector switch lives in the personal edition only. The page reads no app markup, so nothing else had to be cut for the catalog edition.

## Navigation

The plugin adds its own route, sidebar row and palette entry. It does not touch the core Capabilities row, does not intercept clicks, and does not query app markup for navigation, so nothing here depends on the app's internal DOM. The native Capabilities page keeps its own table view; **Open in native Capabilities** in every panel is the hop between the two.

Every surface the page uses is a public one.

## Enable state of desktop halves

`host.pluginDecisions` is deliberately read-only, so this page can read that a desktop half is on but cannot toggle another plugin's desktop half. The row switch and the panel both drive `plugins.manage toggle`, which is the agent half: for a unified package the app materializes the desktop half only while the agent half is enabled, so the switch covers both, and a desktop-only plugin still needs **Capabilities → Plugins** for its interface half. The switch flips the row first and flips it back if the backend refuses, so it never shows a state the backend does not hold. Desktop-only plugins that ship no Python half do not appear in the Installed list at all, because `plugins.manage list` reports packages, not app-level folders.

## Connectors

Configured MCP servers and the curated presets are both readable. Adding a preset needs its environment keys, and that form lives in the native page, so the panel offers **Add from native Capabilities** rather than half-building a server. Hosted connectors (accounts) are not shown: their state lives in the app's own store, not behind an SDK door.

## Catalog size

The plugin list is not virtualized. Catalog rows arrive already ranked by featured then stars from the gateway and render 150 at a time, with the next page loading when you reach the end or press **Load more**. On a 2,380-entry catalog that is a deliberate trade against a virtualization dependency the plugin does not have. Search runs on the gateway over the projected rows, including descriptions, categories, tool names, required keys, identifiers and tags, so it also matches rows not yet painted.

The skills search is debounced by 280ms. Both catalogs need the network on the first load in a thirty-minute window; the installed views do not.

## Wording and identity

A short name is the normalized slug: lowercase, punctuation collapsed to hyphens, a leading `hermes-` dropped, clipped at 30 characters. Some entries already read as slugs, so the short name repeats the title in those rows. It is an identity column, not a second name, and the title is what changes when the catalog gets a human name.

## What an update needs

The desktop half does not reload in place. After installing or updating, restart Hermes Desktop. The dashboard route that serves the projected catalog mounts with the gateway, so a freshly installed Python half answers only after that restart.

## Connector switch (personal edition only)

MCP has no JSON-RPC method for enabling or disabling a server, so the personal edition's connector switch does not go through `host.request`. It posts to this plugin's own `POST /servers/toggle`, which performs the same guarded config write as the app's Connectors tab: it refuses a server that a plugin provides (409), reports an unknown name (404), and leaves a disabled server in the config so it can come back without being retyped. The change lands for the next session or gateway cycle, not in the running one.

## What the public edition drops

The connector switch, and nothing else in the renderer. The listed edition therefore lists connectors with their state and leaves the switch to the native page, and its `plugin_api.py` carries no `POST /servers/toggle` route and imports no `hermes_cli` internals (the guards live behind `hermes_cli.web_routers._common.config_write_scope` and `save_config`, and the SDK exposes no door for that write). Everything else, including the plugin, skill and toolset switches, the archive actions, the artwork scan and **Update all**, is identical in both trees.

## Catalog sources

Both catalog filters read the published snapshots on `nousresearch.github.io/hermes-agent/docs/api`, the same two files the native Capabilities page reads. The skills snapshot is 66 MB of JSON; parsing it costs about five seconds the first time in a thirty-minute window and the gateway then holds the projected rows, which is roughly 100,000 rows of name, description, category, tags and install identifier. Nothing else from the snapshot is kept.

Paging is server-side, so search matches any row in the snapshot rather than only the rows already painted. The trade is that a page request needs the gateway; with the Python half missing, neither catalog paints and the page falls back to the installed list. The parsed rows and the disk copy under `<Hermes home>/cache/hermes-catalog-redesign/` are keyed by the Hermes home, so a process serving more than one profile never hands one profile's rows to another.

## Archived skills

Archived skills are read from `skills/.archive` under the Hermes home of the profile the backend serves. That folder is the whole record: archiving moves the skill's directory from `skills/<name>` into `skills/.archive/<name>`, keeping its files, so a row shows the name, description, category and version its `SKILL.md` still carries, plus that file's modification time as when it was archived. A name already present in `.archive` gets a `-YYYYMMDD-HHMMSS` suffix instead of overwriting the copy that is there. Restoring is the reverse move back to `skills/<name>`, and it fails with 409 if a live skill already uses that folder name. No registry or database entry is written and nothing is deleted. The row switch and the panel's **Archive skill** and **Restore skill** actions run these moves.

The archive routes and the artwork scan carry the selected profile as a query parameter. A request naming a different profile than the Hermes home this backend serves is declined with 409 instead of reading, returning or moving that profile's files, and the page clears its cached rows, drops its open panel and drops its stored install scan for another host or profile. The stored install scan is keyed by `<host>::<profile>`.

## Local artwork

An installed plugin outside the catalog can show an image its own folder already carries: the first file named `icon`, `logo`, `banner`, `hero`, `cover`, `thumbnail`, `preview` or `art` with a `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif` or `.svg` extension, up to 300 KB, searching the plugin folder and its `assets`, `static`, `images`, `img`, `docs`, `media` and `desktop` subfolders. Plugin manifests are found at any depth under `plugins/`, skipping hidden folders, `__pycache__` and `node_modules`. Nothing is fetched for local artwork and no file is written; the scan is cached per Hermes home for fifteen minutes and served from the Python half. Without the Python half running, rows show initials.

## Update all

**Update all** runs `hermes plugins update <name>` once for each installed plugin whose row reports an update, one at a time, with a 120-second limit per plugin. Only plain plugin names reach the command line; anything else in the request is ignored. The button appears on the plugins view when an installed plugin reports an update. Progress is polled from `/catalog/update-all/status`, and the job state lives in the backend process that started it. The command is the user's own Hermes CLI on PATH, so updates land through the same plugin manager and catalog pins a CLI update uses.

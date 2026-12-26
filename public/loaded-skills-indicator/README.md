# Loaded Skills Indicator

Owned edition in `hermes-agent-awesome-plugins` at version 1.0.1, maintained by
Apostol Apostolov. Based on `yugasurfer/loaded-skills-indicator` (MIT); the
Markdown file preview and toolbar polish are proposed upstream in
[yugasurfer/loaded-skills-indicator#5](https://github.com/yugasurfer/loaded-skills-indicator/pull/5).
Stored-session routing and unavailable states follow upstream PRs #1 (BrokeSkill) and #4 (zivilyyyn); plugin-pack skill scanning and two-button available rows follow PR #2 (Prediction6767).

A Hermes Desktop status-bar chip that answers one question:

> **Which skills are read into this conversation's context right now?**

`Skills: ●6 ○2` in the bottom-right cluster: a filled dot for the skills still
in context, a hollow dot for the ones compression pruned. The words live in the
hover tooltip (`6 skills loaded`, `2 skills pruned by compression`) so the chip
spends its width on the counts. Click it for the list:

![The status-bar chip and its popover listing loaded skills](docs/chip.png)

| Row | Meaning |
|---|---|
| **bold name**, accent dot, `in context` | the skill body is still in the transcript — the agent can use it without re-reading |
| *ghosted* name, hollow dot, `pruned` | the body was reduced to a `[SKILL_PRUNED: …]` marker by context compression; `skill_view` is needed again |
| *(not listed)* | never loaded in this conversation — the plugin never pads the list with inventory |

`⌘K` → **Skills: open pane** docks the same list beside the conversation
(resizable and closable; re-running the command re-fronts it). The chip's popover
has an **Open pane →** link too, and the pane's footer links to the full-page
view at `/loaded-skills`.

The pane has two views behind a segmented chip selector, **loaded** and
**available**, with the in-context / pruned counts right-aligned on the same
row:

| View | What it shows |
|---|---|
| **loaded** | the transcript view above — what is in context right now |
| **available** | every skill on disk, grouped by category, with its description and a dot when it is already loaded; click a row to preview its Markdown, or press `+` or double-click to put `/<skill>` in the composer, ready to send |

![Docked pane, loaded view](docs/screenshot.png) ![Docked pane, available view](media/pane-available.png)

These images are rendered from the shipped `desktop/plugin.js` with a synthetic skill fixture, not from a native Desktop window capture; see [docs/screenshots.md](docs/screenshots.md) for provenance and the retake command.

`⌘K` → **Skills: open all skills** opens the pane straight on the inventory.
Clicking a skill selects it and opens a Markdown preview below it; `+` or
double-click still puts `/name` in the composer without opening the preview.
Clicking never submits.

### Skill Markdown preview

Click any skill row in the docked pane (loaded or available view), or the ↗
button in the chip popover, to open its documentation beneath the list. The
preview takes **75% of the browser area** by default; drag the divider between
the list and preview to resize (25–85%), click `×` or press `Escape` to close.
The selection, last-viewed file and split ratio persist across reloads and
follow the active profile.

Above the preview is a dropdown with **`SKILL.md` first**, followed by every
other `.md` file in that skill's core folder and subfolders, grouped by folder
(e.g. `references/`, `templates/`). Choosing a file shows its full text below.
The toolbar ends with `N md files · KB` and the `×` close button at the far
right. Nested skills' `SKILL.md` files, hidden directories and symlinks escaping
the skill folder are excluded.

The document is rendered as normalized, simple Markdown: headings, paragraphs,
bold/italic/strikethrough, inline code, fenced code blocks, nested lists with
dim bullet markers, blockquotes, tables, horizontal rules and links. It emits no
raw HTML and truncates no rules. For `SKILL.md`, YAML frontmatter becomes a
compact metadata strip with a toggle to inspect the raw YAML. Relative `.md` links inside the
document navigate to that file within the same skill, `#heading` links scroll
to the heading, external links use the OS browser, and **Copy** copies the raw
Markdown. **Insert /name** puts `/name` in the composer without submitting.
Long files scroll inside the preview with the file dropdown pinned on top.

If the backend is disabled for the active profile, the preview explains that
rather than guessing; a transcript-only loaded skill with no matching files on
disk offers a link to the available-skills view.

## Requirements

- Hermes Agent **0.22.5 or newer** (the desktop SDK surface it uses,
  including `host.openWorkspace`, `host.composer` and `focusedSessionId`, is
  newer than 0.21), with the desktop app running.
- No Python dependencies, no API keys, no configuration.
- Built and tested on **Linux** (GNOME/Wayland, Hermes v0.22.5). Everything it
  touches is cross-platform: the desktop SDK, `state.db` and `SKILL.md` files.
  macOS and Windows are untested by the author.

## Install

From the catalog, once listed:

```bash
hermes plugins install loaded-skills-indicator --enable
```

The desktop half is copied into the app root **opt-in**, like every unified
package: open **Settings → Plugins** and switch **Loaded Skills Indicator** on.
Restart Hermes Desktop if the chip does not appear. The loader caches folders
it has already scanned and only re-reads a folder it has not seen.

From a checkout (development):

```bash
git clone https://github.com/<owner>/loaded-skills-indicator
cd loaded-skills-indicator
ln -s "$PWD" ~/.hermes/plugins/loaded-skills-indicator
hermes plugins enable loaded-skills-indicator --no-allow-tool-override
mkdir -p ~/.hermes/desktop-plugins/loaded-skills-indicator
cp desktop/plugin.js ~/.hermes/desktop-plugins/loaded-skills-indicator/plugin.js
```

`desktop/plugin.js` is a plain file with no build step. Re-copy it after
editing (or symlink it) and the app hot-reloads it in place.

### Other profiles

The backend package is per-profile (`$HERMES_HOME/plugins/`): copy the folder
into `~/.hermes/profiles/<name>/plugins/` and enable it there. The desktop half
is app-level and is shared by every profile; without the backend it still works,
in degraded mode (see below).

## Disclosure

What this plugin touches, for anyone deciding whether to install it:

1. **Reads the local transcript.** `dashboard/plugin_api.py` opens the profile's
   `state.db` read-only (`mode=ro`) and reads the ACTIVE message rows of one
   session to decide which skills are still in context. No writes, no other
   tables.
2. **Reads skill Markdown files.** The "available" view asks `GET /available`,
   which reads `SKILL.md` frontmatter (name, description, category) under the
   profile and bundled skills directories. The preview asks `GET /files` and
   `GET /file` for the selected skill's `SKILL.md` and sibling/subfolder `.md`
   files. Both are read-only and restricted to the skill's own folder; no other
   files on disk are read.
3. **Types into your composer.** Clicking `+`, double-clicking an available
   skill, or pressing **Insert /name** in the preview calls
   `host.composer.insertText` with `/<skill> `; it never submits. If that
   surface is missing the command is copied to the clipboard
   (`ctx.os.writeClipboard`).

No network calls, no telemetry, no credentials, no subprocesses, no self-update
machinery. The plugin never mutates a session, a skill or a config file.

## Why a backend

`session.history` is the only transcript RPC a renderer can call. It strips
tool-result bodies except for `write_file` / `patch` / `skill_manage`. So from
the UI alone you can see *that* `skill_view` ran, never whether the body is
still there. `state.db` has the bodies, so `plugin_api.py` reads the ACTIVE
rows (`active = 1`, not compacted) and reduces them to a small list:

- assistant `tool_calls` → `tool_call_id` → the `skill_view` argument name;
- `skill_view` tool row with a body → **full**; with a prune marker → **pruned**;
- `success: false` / `[skill_view] … FAILED` → ignored (nothing was read);
- `/skill`, bundle and auto-load scaffold turns → every skill they name (the
  three scaffold shapes are parsed locally, with no import of Hermes internals);
- prune markers in any row's text (compaction summaries) → **pruned**.

The last event for a name wins, so a re-read after a prune goes back to **full**.
The route is read-only, cached for 1.5 s, and tries this request's home, the
default root and every profile's `state.db`. The router can run in a plugin host
whose process home is the launch profile.

The "available" view does not reimplement the agent's view of the library: the
list comes from the gateway's own `skills.manage` RPC (so disabled and
platform-filtered skills stay hidden), and `GET /available` only enriches it with
descriptions. Backend unreachable → names still list, descriptions go missing.

## Degraded mode

If the backend is not reachable (package not enabled for the active profile, or
a gateway that does not serve `/api/plugins/`), the chip falls back to the
display transcript: `skill_view` invocations are still listed and prune markers
are still read, but a pruned body whose marker the summarizer dropped cannot be
told apart from a live one. The footer says so: *"Backend off — display
transcript only"*.

## Behaviour

- Refetches every 5 s, on any gateway event that could touch skills/tools, when
  the focused session changes, and when the window regains focus.
- Follows the focused chat (`host.state.focusedSessionId` /
  `focusedStoredSessionId`), including session tiles.
- Zero skills → a filled dot and `0`, and the popover says nothing is loaded.
- Right-click the status bar to hide the chip (it is listed as **Loaded
  skills**); the ⌘K pane keeps working either way.
- A gateway caches a mounted plugin router, so after a plugin *update* a new
  backend route needs a gateway/app restart before it answers. The UI degrades
  instead of breaking while that is true.

## Layout

```
plugin.yaml, __init__.py       # agent half (inert register stub)
desktop/plugin.js              # the UI: chip, popover, docked pane, page
dashboard/plugin_api.py        # /skills, /available, /files, /file, /health (FastAPI router)
dashboard/manifest.json        # {"api": "plugin_api.py", "tab": {"hidden": true}}
tests/                         # unittest, no dependencies
```

## Development

```bash
python3 -m unittest discover -s tests -t tests -v   # 23 tests, stdlib only
hermes plugins validate . --install-deps            # the catalog CI gate
```

The tests stub FastAPI's two import-time names, so the router's pure functions
(transcript analysis, `SKILL.md` scanning, scaffold parsing) run anywhere.

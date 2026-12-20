# Voice Gate

![Version](https://img.shields.io/badge/version-1.5.0-blue)

Voice Gate reviews prose files Hermes changes before a turn finishes. It finds wording and structural patterns that deserve another read, then asks for a source-faithful revision or an explanation for keeping the passage. A match is an editorial signal, not evidence of AI authorship.

![Voice Gate](docs/hero.png)

## What it checks

The built-in checker has 75 rule families. They cover stock phrases, vocabulary bands, repeated sentence shapes, formatting, and text left over from an assistant or draft. Documentation conventions, code, quotations, and exact syntax receive different treatment from ordinary prose.

The complete humanizer skill and all nine references are included as a local versioned review contract. [The comparison](docs/HUMANIZER-COVERAGE.md) maps all 110 catalog patterns to the implementation, records defects fixed since 1.3.5, and explains the remaining limits. Rules about evidence, coherence, reader priorities, narrative, and voice need contextual judgment. Turn on **Review meaning and structure** to use your selected Hermes model for those checks. The request sends the reviewed documents under opaque IDs, a compact pattern catalog, and only the approved profile fields needed for classification; the full reference corpus stays on this machine. Fully excluded files are not sent, and a pass adds one provider request.

**Ask once** (`warn`) raises findings once. **Review and revise** (`improve`) allows at most two review opportunities, compares protected material and quantities, and reports lack of progress. **Off** (`skip`) disables automatic review. The hook runs on changed files reported by Hermes; ordinary chat replies need an explicit tool check.

Markdown, plain text, reStructuredText, AsciiDoc, Org, LaTeX, HTML, and simple text PDFs are supported. The PDF reader does not provide OCR or reconstruct complex font mappings and layouts. Preservation checks recognize Markdown spans and quantity changes; they cannot prove semantic equivalence.

## Settings

![Voice Gate settings](docs/settings.png)

The screenshot shows the earlier settings layout; Quiet mode, Scheduled and headless runs, and the multiline allowlist are described below.

<!-- @if public -->
Personal edition shown. The public edition omits the Writing profile field, the `voice_gate_profile` and `voice_gate_learn` tools, the voice-profile-builder skill, the scheduled-run mode, the personal agent switches, and local diagnostics.
<!-- @endif -->

Open Settings, Plugins, Voice Gate. Everyday review settings and file exceptions stay visible. Vale, agents, and individual checks sit in collapsed sections; Advanced rules groups the checks by purpose. Settings are saved for the profile named on the page through the host's plugin settings scope, and the page reloads when Hermes broadcasts its settings-changed event. Loading uses the Desktop query cache, so repeated mounts share one request; a failed load shows an error state with Try again.

Voice Gate contributes no status-bar surface; its only desktop surface is the settings page. The redesign caveat is that status-bar items have no strip in the redesigned shell and appear only in its rail's System popover in Advanced mode, so Voice Gate has no status-bar presence in either shell. The page's copy follows the redesign's Agents and Routines labels.

Prose em dashes are flagged by default. A bullet label separator such as `- Status — Ready` is formatting and remains allowed. A Markdown table with its delimiter row is protected, so its cells are not scanned; a lone line with pipes is still prose. This avoids a finding that requires an edit the review would refuse. A prose sentence in a bullet still follows the prose policy. Code, quotes, and literal examples remain protected.

The full-width **File exceptions** box shows five rows and a dim example until you enter text. Write one rule per line, followed by a colon and comma-separated filename patterns:

```text
signposting: README.md, docs/**
bold_lead_bullets: CHANGELOG.md
marketing_adjectives: *.generated.md
pattern_97: stories/**
all: vendor/**
```

Use the family name without `tell_`, a catalog key from `pattern_1` through `pattern_110`, or `all` for every check. A filename matches at any depth; `docs/**` matches a docs subtree, including absolute paths. Exceptions apply only when a check has a file path. Turning off a family also removes its turn-time Vale findings.

**Quiet mode** narrows the turn gate and keeps its findings out of the reply. With it on, a changed file is checked only when it matches a row in **Quiet mode file allowlist**. Write one glob per line; a row matches the file name, the whole path, or any folder suffix. A single `*` stays inside one folder and `**` spans folders, so `Sermon/**` covers that tree, `Sermon/*.md` covers only its top level, and `*bulletin*.md` covers a file at any depth. A line is read verbatim, so `#`, commas and semicolons stay part of the name. The nudge names the families that fired and asks for the edit without describing the review, so the answer the reader already received is not followed by a second message about prose. Both settings are off by default, and an empty allowlist checks every changed file.

<!-- @if personal -->
An answer of `[SILENT]` is never reviewed. In a scheduled or headless run, **Scheduled and headless runs** (`unattended_mode`) defaults to `log`: findings go to the plugin log and the run finishes with the answer it already had, because nobody is present to act on a review nudge. Set it to `review` to keep the interactive nudge. The plugin asks Hermes 1.0.8 for the real cron execution context and falls back to the session environment when that method is unavailable.
<!-- @endif -->

## Tools

- `voice_gate_check` checks text or paths and returns findings, review guidance, and gate eligibility.
- `voice_gate_review` returns the review plan, runs optional model analysis, or records an assessment tied to the exact file contents. A recorded assessment cannot waive changed protected material or the strict prose-dash policy.
- `voice_gate_vale` reports status, checks files, or installs the pinned Vale executable.

## Vale

[Vale](https://github.com/vale-cli/vale#install) is a local prose style checker. It is an independent project; the Microsoft writing style can be installed as a Vale style package. The settings page explains Vale above its controls and links to its GitHub installation guide.

Leave **Vale executable** blank to use the plugin-managed copy. The bundled style pack needs no download. Optional installation verifies the archive against a digest pinned in the plugin before extracting it. Checking and installation request approval before starting a program; status only reports state and grants no consent. Only the pinned binary inside the plugin data directory can be approved or run, and approval is checked against a freshly read digest, so a replacement asks again. Approval directives need Hermes v2026.7.7 (semver 0.18.1); this plugin requires Hermes 1.0.8 or newer.

Vale is off by default. Its turn-time findings respect family switches and file exceptions; standalone Vale uses the generic pack and does not reproduce a personal profile. The Python checker works without Vale or model review.

## Install and update

```sh
<!-- @if personal -->
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/personal/voice-gate
<!-- @else -->
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/public/voice-gate
<!-- @endif -->
```

Restart Hermes Desktop after updating so both halves load the same version.

## Development checks

Run the Python scripts in `tests/`, `python scripts/check_style_pack.py`, and `node tests/test_settings_page.mjs`. Set `HERMES_AGENT_ROOT` to a Hermes checkout with Desktop dependencies installed for the settings test. The test mounts the actual page with an SDK fixture and checks scoped loading, editing, validation, and saving; it is not a screenshot test.

Both editions are generated from one canonical source under `source/voice-gate/` in the plugin repository. Run `python scripts/generate_voice_gate_editions.py` and `python scripts/check_voice_gate_editions.py` from the repository root after editing the canonical files; the parity check fails when either committed edition drifts.

<!-- @if personal -->
## Personal writing profiles

This edition also registers `voice_gate_profile`, `voice_gate_learn`, and the voice-profile-builder skill. Load an approved JSON profile from `HERMES_HOME/voice-profiles`, or supply its path. YAML profiles use the host's optional `ruamel.yaml` support; PyYAML is not required. An invalid profile is reported and falls back to the built-in rules.

Learning accepts explicitly curated author samples and saves a draft for review. It does not infer bans from absent punctuation, reverse frequent author signatures into prohibitions, overwrite an existing profile, or establish authorship. Private profiles and author corpora are not shipped with the plugin.

## Local diagnostics

The personal edition records plugin startup, tool calls and their outcomes, gate decisions, file skip reasons, rule counts, profile reloads, preservation checks, Vale results, model review outcomes, and elapsed times. Each gate or tool call has an operation ID so its events can be read together. File and session identifiers are hashed; content hashes help identify repeat checks without retaining the writing. Logs contain counts and rule names, without document text, review assessments, setting values, full paths, or exception messages. Error records retain the exception type and stack locations.

Backend events are JSON Lines in `<HERMES_HOME>/logs/voice-gate/events.jsonl`. On this Windows installation, that is normally `%LOCALAPPDATA%/hermes/logs/voice-gate/`. Each file is limited to 2 MiB, with four rotated backups, for at most 10 MiB of event files plus a one-byte lock. Bot processes using separate Hermes homes have separate limits. Individual events are capped at 16 KiB. Logging failures do not block the plugin; events may be dropped when another process holds the log lock.

Settings load and save timing is kept separately in Hermes Desktop local storage under `voice-gate.personal.settings-diagnostics.v1`, with at most 128 events and 64 KiB. These records include request duration, errors, repeated loads, and form readiness without setting values. They can be inspected in Desktop developer tools with `JSON.parse(localStorage.getItem('voice-gate.personal.settings-diagnostics.v1') || '[]')`. Remove that key to clear the settings history. Backend files can be deleted while Hermes is stopped; they are recreated on the next event. Restart Hermes after updating to activate backend logging.
<!-- @else -->
The public edition uses the built-in rules and does not register personal-profile inspection or learning, the voice-profile-builder skill, or local diagnostics. Both editions share the checker, contextual review, Vale pack, and settings implementation.
<!-- @endif -->

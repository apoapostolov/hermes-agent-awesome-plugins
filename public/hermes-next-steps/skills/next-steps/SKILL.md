---
name: next-steps
category: software-development
description: "Authoring rules for Next Steps chips: directive syntax, attributes, reply types and when to skip."
version: 1.0.0
author: Apostol Apostolov
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [next-steps, chips, chat, ux, directives]
---

# Next Steps authoring

End a reply that opens a concrete fork with options, not with a promise. The desktop renderer draws a `::nextsteps{...}` paragraph as a chip card under the reply. A click composes the next user turn.

## Two channels

Prefer the `next_steps` tool. Pass `options` as an array: no escaping, numbers or brace balancing, and validation rejects a bad list before it reaches the reply. The tool registers chips for the reply being written; the hook appends the directive. Write the prose, never a directive as well.

Without tool calling, write one `::nextsteps{...}` paragraph alone on the final line. One block per reply. A second block is an emit bug.

## The brace contract

Exactly one `{` and one `}`. Write every attribute inside them before closing. Anything after the closing brace is stray text (`q2="..."} title="..."` leaves the title visible under the chips). The body has a 2048-character cap; keep lists short and drop decoration before options.

Never put a directive inside prose, a list, a heading or a code block. Never follow it with a tool call or JSON. The prose says what was done; the chips carry what follows.

One representation per reply. Do not write a numbered or bulleted list of the same options in prose. A short lead-in is fine; a full list is not.

## Attributes

All attributes are ASCII keys, written inside the one brace pair. Values are in the reply's language.

| Attribute | Meaning |
|---|---|
| `qN` | Option N, 1-based. Two to six for ordinary choices, up to eight for a genuine interview. Use imperative, specific labels from this conversation. |
| `title="..."` | Small label above the card. Use it instead of a prose heading. |
| `dN="..."` | Dim second line under option N, only when the label alone misreads. Never a restatement. |
| `tags="1:best:recommended; 3:slow:~10 min"` | One display-only tag per option, `index:tone:text`. Tone maps to a theme colour; an unknown tone falls back to the accent. Never sent with the click. |
| `multi="0"` | Opt out of multi-select when the options are exclusive. Two or more options are pickable by default. |
| `alt="1,3"` | 1-based pairs that exclude each other. An option meaning "leave things as they are" opposes every action. |
| `rec="1,3"` | Classifier's picks, from `next_steps_recommend`. Never write a guessed `rec` or a printed tool call. |
| `risky="2"` | Options the classifier marked as damaging. Classifier output only. |
| `carry="1"` | Re-offer earlier unanswered options from this chat. |
| `carrymax="2"` | Stamped by the agent half from the maximum-prompt-age setting. Do not author it by hand. |
| `steer="1"` | Make Send target the running turn. The separate Steer button needs no flag. |
| `answer="1"` | Checkbox and reply field per option, for a reply that asks several questions. Sends `N. question: answer` lines. |
| `proceed="1"` | One confirmation chip for unfinished work waiting on a bare yes, with Request Alternative. |
| `sid="..."` | Session fingerprint stamped by the hook. Never author this by hand. |

## Reply type

Choose on what the user must do, not on topic or language.

| End of the reply | Shape |
|---|---|
| A follow-up question, one answer is enough | plain chips, one click sends |
| Items the user answers point by point | `answer="1"` reply fields |
| Items the user selects together | multi-select with Send |
| Vague request or unresolved plan decisions | `next_steps_grill`, only when the grill setting is on |

`kind="multi"` and `kind="answer"` are accepted as aliases for the reply types. An unknown `kind` falls back to plain chips.

## When to skip

No chips for one-line answers, pure Q&A, definitions, opinions, mid-task progress notes, or a reply that already ends in a native `clarify` choice. Clarify owns multiple-choice questions. Next Steps owns the reply's own next-step fork.

## Other surfaces

Telegram, WhatsApp, Discord, cron, TUI, CLI and phone clients cannot draw chips. Never write a directive or call `next_steps` there. End with a short numbered list of concrete options. The outbound guard turns any directive that still arrives into the same plain list, including a directive written for a desktop session when the turn was submitted from a phone, so the reply never shows directive source text.

## Anti-mimicry (after compaction)

After context compaction, earlier chip blocks can appear in history as plain `1. 2. 3.` lines because they were degraded for a phone or text channel. That list is output, never source syntax. On Desktop keep calling `next_steps` or emitting `::nextsteps{...}`; do not imitate the numbered lines you see in the transcript.

<div align="center">
  <a href="https://github.com/NousResearch/hermes-agent"><img src="https://github.com/user-attachments/assets/ac2f5702-c842-4b2e-9340-737481fa0ece" width="96" height="96" alt="Nous Research Hermes mark" /></a>
  <h1>Next Steps</h1>
  <strong>End a reply with options instead of a promise.</strong>
  <p>Clickable next steps under every reply. Tick several and one send delivers them together.</p>
  <p>
    <a href="plugin.yaml"><img src="https://img.shields.io/badge/version-1.2.8-2ea44f" alt="Version 1.2.8" /></a>
    <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license" /></a>
  </p>
</div>

<div align="center">
  <img src="docs/hero.png" width="100%" alt="Next Steps" />
</div>

## Screenshots

### Carry queue

<div align="center">
  <img src="docs/screenshot.png" alt="Three answers left unanswered, carried under a later reply with age labels, a dismiss cross and Clean Old Proposals" />
</div>

### Grilling interview

<div align="center">
  <img src="docs/grill.png" width="900" alt="The ten-circle grill rail: an open question with Done, eight full-width choices, mixed answered skipped and unseen states, and the final composed post" />
</div>

## What You Can Do

### Pick the next step

- End a reply with two to six steps instead of "say the word and I'll push it"; a grilling question can need up to eight. A click marks that step, and **Confirm** under the list sends it back as a normal user turn, so the next message is already written and a stray click cannot start one.
- Tick several and finish with two buttons. With two or more options the row is multi-select: **Send** carries a count, so three picks become one message with three lines rather than three queued turns, and the small **Steer** button beside it sends the same picks into the turn already running. Press `1`–`9` to toggle an option and Enter to send the picks. A block registered with `multi="0"` closes with its own **Confirm** button, so both kinds of row read the same way: mark the choice, then send it.

### Mark and explain options

- See which options are worth taking now. A decision classifier tags them **Recommended** in the accent tint and they start ticked; several can carry the tag when they belong together, never all of them, and never beside "leave it as it is".
- Continue without typing confirmation. When a reply leaves a next action waiting on a bare yes, a decision classifier can draw one **Proceed** chip and a smaller **Request Alternative** that asks for different options instead. Completed reports, plain answers and replies that already offer chips are left alone.
- See which options could cost you something. An option the classifier reads as able to damage files, a build or money carries an amber **RISKY** pill. The pill stays off until you enable **Mark risky options**.
- Read a label that would otherwise mislead. The agent can attach a dim second line to any chip, clipped at two wrapped lines with the full text on hover.
- Name the group in one line. A `title` draws a dim label above the card, so the agent never writes a prose heading that appears twice.
- Attach a short tag to an option. A duration, a cost or a novelty hint rides under the label in display-only text; the tone picks a theme colour, and the tag is never sent with the click. A chip the classifier already marked RISKY shows one warning, not two.
- Let two options exclude each other. Alternating options are drawn next to each other and picking one greys the other; the option that means leaving things alone closes the row.
- Give the user a way out of the list. An opt-in free-text row lets someone type a remark none of the options covers; Enter sends it as the next turn and closes the block.

### Answer several questions

- When the reply asks questions rather than offers actions, the `::nextsteps{answer="1" ...}` directive draws a checkbox and a reply field for each option; typing selects that row, and one send delivers `1. <question>: <answer>` lines. A ticked row left blank sends just its numbered question. The `next_steps` tool always draws chips.

### Carry and steer

- Pick up what earlier replies left unanswered. With carry on, every reply shows the five newest unanswered options first, each with how many replies back it was offered and an X to drop it; the rest sit behind an `+N older proposals` row, and the stored queue caps at twelve. The value starts at two prompts, so anything older retires, recommended options included.
- Answer mid-turn. A step clicked while a turn is working joins the queue as the next turn; with steer on it also reaches the live turn so the text lands mid-request, and a refused steer still becomes that queued turn. **Steer** makes that choice per click: on a busy chat it addresses the live turn and never falls back to the queue, warning you instead if the turn refuses it so the block stays unsent and can be retried. On an idle chat the button is hidden; **Send** starts the normal turn.

### Grill a decision

- On a vague request or a plan with real open decisions, the agent can put up to ten questions behind a ten-segment rail. Each is a choice or an open answer, with **Recommended** and **RISKY** pills where they apply. **Back**, **Next** and **Skip** walk the questions, Next rotating to the next unanswered one with wrap, and one **Send** delivers every question with its answer or skipped marker.
- The interview is off by default. Turn on **Multi-Step Grill Interviws** in Settings to register `next_steps_grill`, `/grill-me` and the bundled skill; a written `::grill` directive is removed while it is off.

## How It Works

The agent half registers the options through the `next_steps` tool, or writes a `::nextsteps` directive when tool calling is off, and a bundled prompt rule asks it to end a choice that way. A bundled authoring skill carries the full emit rules without inflating the prompt. The outbound hook repairs a premature closing brace and any stray closing braces before the reply is stored, bounds an overlong directive body without cutting an option, and turns any directive that reaches a surface without chips into a plain numbered list. It does the same when the turn came from a phone client, even inside a desktop session. A desktop or webapp client keeps chips even if the pipeline platform label drifts, and the emit rule tells the model not to imitate numbered lists left in a compacted transcript. The renderer half draws the row under the reply and sends the text back as a normal user turn. Every chip in a block shares one width, set by the longest option, and per-block state survives a reload.

The grilling interview uses the same two halves, but only when **Multi-Step Grill Interviws** is on. `next_steps_grill` registers up to ten questions, or the agent writes a `::grill` directive when tool calling is off; the renderer draws the rail and sends one final message with every answer. Type `/grill-me` to load the bundled interview skill and start the rail immediately. With the interview off, none of those surfaces register and the agent half removes a written `::grill` directive before the reply is stored.

## Settings

Open Settings, Plugins, Next Steps.

| Setting | Default | What it does |
| --- | --- | --- |
| Ask the decision classifier which steps to pick | on | Asks for recommendations before the options are written, one classifier call per reply that offers a choice. |
| Proceed Button on simple next step | on | Draws Proceed and Request Alternative when a classifier reads a simple next-step reply as unfinished work waiting on a yes. One classifier call per reply with no chips. |
| Multi-Step Grill Interviws | off | Registers the multi-step interview tool, `/grill-me` and the bundled skill; with it off a written `::grill` directive is removed. Needs a plugin reload or a new session. |
| Accent the recommended options | on | Keeps the accent tint on a recommended chip that is not ticked. |
| Mark risky options | off | Adds the amber RISKY pill to options that could damage something. |
| Carry unanswered options forward | off | Lists earlier replies' unanswered options under every reply, youngest first. |
| Maximum prompt age to carry | 2 | Retires carried options older than this many prompts; recommended options obey the same limit. |
| Send a chip result as a steer | off | Makes **Send** try the live turn first when the chat is busy, with the queue as its fallback. The separate **Steer** button is always available and never falls back. |
| Jev API key | empty | TypeSafe key with Jev access, stored in the host credential store. One direct Jev request per judgement; no key means no classifier marks. |
| Turn a written offer into options | off | Rewrites a closing offer written in prose into the same row before the reply is stored. |

Recommendations, Proceed and the RISKY pill read the **Jev API key** setting. The plugin sends one typed request to TypeSafe Jev for each reply that needs a judgement; no other classifier plugin has to be loaded. The key stays in the host credential store and never enters a reply. Without a key the chips work exactly the same, Proceed is never drawn, and existing chips are simply never marked.

## What the agent writes

### Choice directive

The tool takes `options`, `multi`, `answer`, `recommend`, `alternates`, `risky` and `subtitles`. Without tool calling the same row is a directive:

```
::nextsteps{multi="1" rec="1" risky="2" q1="Push the branch and open the PR" q2="Force-push over the review commit" q3="Write the release note first" d2="Rewrites origin, discarding the commit already there"}
```

`q` attributes are the labels, `dN` a subtitle for option N, `rec` the recommended indexes, `alt` pairs that exclude each other, `risky` the indexes that carry the pill, `title` a label above the card, `tags="1:slow:~10 min"` display-only tags, `other="1"` the free-text row with an optional `otherlabel`, `proceed="1"` marks a single confirmation block and draws Proceed with Request Alternative, `carry="1"` records the reply's options for later ones, and `steer="1"` changes what **Send** does on a busy chat. The **Steer** button needs no directive flag; it appears beside Send whenever a block has a finalisation row. `answer="1"` replaces the chip row with a checkbox and reply field per option; `kind="answer"`, the spelling used by Follow-up Chips, works too. `next_steps_recommend` returns the classifier's pick without drawing anything; its numbers go in `rec`, and a call or a `recommend=` attribute printed into the reply instead is removed before the reply is stored.

### Answer directive

Answer mode is for a reply that asks several questions, not for choosing between actions:

```
::nextsteps{answer="1" q1="Deploy at 16:00?" q2="Tag v1.3.0?"}
```

### Grill directive

A grilling interview is a second directive, available only while **Multi-Step Grill Interviws** is on. `next_steps_grill` takes a `questions` array; without tool calls the same interview is written as:

```
::grill{q1="Keep or rewrite?" k1="c" o1="Keep|Rewrite" y1="1" r1="2" q2="Why?" k2="o"}
```

`qN` is the question, `kN` is `c` for choice and `o` for open, `oN` holds the pipe-separated choices, `yN` and `rN` mark recommended and risky choices (or the whole open question with `1`), and `sid` names the chat. The rail holds up to ten segments, and a choice question up to eight answers.

## Install

Requires [Hermes Agent](https://github.com/NousResearch/hermes-agent) **0.22.0 or newer**.

```bash
hermes plugins pack install https://raw.githubusercontent.com/apoapostolov/hermes-agent-awesome-plugins/main/hermes-pack.yaml
```

Or this plugin alone:

```bash
hermes plugins install apoapostolov/hermes-agent-awesome-plugins/public/hermes-next-steps
```

Enable **Next Steps** under **Capabilities → Plugins**, then `Ctrl+K` and **Reload window** so the renderer half loads. The agent half is live immediately; the chips appear only after the reload.

Follow-up Chips and Next Steps draw the same slot under a reply, so disable one before enabling the other.

## Requirements / Limits

Desktop plus gateway, and the same per-chat state through `ctx.storage`. A step is a sentence, so a vague option sends a vague request; the plugin does not rewrite what the agent wrote. Ticks are per block, so two blocks open in one reply keep separate picks. The carry queue is stored per chat, and clearing a chat clears its queue. A subtitle is authored by the agent and nothing checks it against the label. The RISKY pill is a classifier's opinion about consequences, not a reading of your repository. The multi-step interview needs the **Multi-Step Grill Interviws** setting and is off by default.

This is the catalog edition and stays inside the plugin SDK. It drops the two surfaces that reach into the app's own DOM: the chip border no longer runs Hermes' arc while a reply works, and a carried label does not jump back to the reply that offered it. The personal edition has both, and `personal/hermes-next-steps/LIMITATIONS.md` names the hooks they need before this edition can carry them too.

## Where this comes from

An extended edition of **Follow-up Chips** ([nuonrg/hermes-plugin-followup-chips](https://github.com/nuonrg/hermes-plugin-followup-chips)), which it grew out of and still shares the idea with: a reply ends with clickable options that send a step back as the next turn. Next Steps carries that further with the classifier marks, subtitles, the alternating and deferral ordering, the carry-forward queue, and the steer setting.

## License

[MIT](../../LICENSE)

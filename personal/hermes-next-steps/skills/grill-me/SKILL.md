---
name: grill-me
category: software-development
description: "Adversarial plan interview through the Next Steps grill rail."
version: 2.2.0
author: "Rafael Zendron (rafaumeu) + Matt Pocock (mattpocock/skills, grilling) + Hermes Agent"
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [planning, adversarial, interview, decision-tree, pre-implementation, alignment]
---

# Grill Me (Next Steps)

Stress-test a vague idea or a plan with open decisions before writing code. Model
the plan as a design tree: every decision branches into the decisions that depend
on it. Interview the user in rounds until every branch is settled and nothing is
silently assumed.

## Start the interview

Call `next_steps_grill` immediately with a `questions` array. Do not write the
questions in prose, do not write a `::grill` directive when the tool is available,
and do not start implementing. Up to 10 questions are accepted. Each choice
question takes up to 8 short answers; a question without choices takes typed text.
Give each question your recommended answer and mark choices whose answer could
damage files, a build or money as risky. The rail draws under your reply, and one
final message carries every question with its answer or skipped marker.

If this skill was reached through `/grill-me`, the command has already told the
session to load this skill and call `next_steps_grill` now. Do the same when the
user asks to be grilled, to have a plan stress-tested, or to interrogate an idea.

## Frontier rounds

The frontier is every decision whose prerequisites are already settled, the
questions you can ask now without guessing at answers you have not heard. Ask the
whole current frontier in one round, numbered, each question carrying your
recommended answer. A question that depends on another question still open in this
round belongs to a later round.

```
Q1 - <question title>: <question body, options if relevant>
Recommendation: <your recommended answer and one-line why>

---

Q2 - <question title>: <question body>
Recommendation: <...>
```

Facts are your job; decisions are the user's. Find facts in the codebase, docs,
config or the environment yourself. Do not ask for what you can look up. Each
answer reshapes the tree: settled decisions push the frontier outward and unblock
dependent questions. Recompute the frontier, then ask the next round.

## Question coverage

- Understanding: the actual objective, what is in and out of scope, constraints, users.
- Technical decisions: why this approach and not another, what happens if it fails,
  the worst case, how to roll back, and the pattern the project already uses.
- Edge cases: what the user could do next, a dependency going down, 100x volume,
  security implications.

## Synthesis

When the frontier is empty, summarize every decision, list what remains open and
what is explicitly out of scope, then ask whether to start implementing or adjust
anything. Do not act before the user confirms shared understanding.

## Pitfalls

1. A question that depends on an unanswered question is a guess wearing a question mark.
2. Skipping the codebase turns a plan into fiction; read the source first.
3. "I don't know" is a start, not an answer: offer options, trade-offs and a recommendation.
4. Writing code during the interview defeats its purpose.
5. Being agreeable is not a service: find the problems, with evidence.
6. Use the language the user speaks.

## Attribution

Adapted from grill-me v2.2.0 by Rafael Zendron (rafaumeu), Matt Pocock
(mattpocock/skills, grilling) and Hermes Agent, licensed MIT. This copy is
plugin-scoped: it teaches the `next_steps_grill` rail instead of a prose interview.

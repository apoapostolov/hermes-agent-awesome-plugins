"""The single Proceed chip, when a reply leaves an action unconfirmed.

Some replies do not offer a choice. They say what the assistant can do next, or
leave work unfinished, and invite a bare "yes", "proceed", "go ahead" or "say
the word". Those replies used to require the user to type the confirmation.

This module asks the same decision classifier the recommendations use one typed
yes/no question about the whole reply. A yes draws a single chip pair: Proceed
sends the confirmation, and the smaller Request Alternative asks for different
options. Without a classifier, or when the answer says no, nothing is drawn and
the reply is left exactly as it was.
"""

from __future__ import annotations

import json

# The classifier tools, in the order they are tried. `nerve_assess` is the
# current name; `jev_assess` is the older native name of the same contract.
RANKERS = ("nerve_assess", "jev_assess")

YES = "yes"
NO = "no"

# More likely than not, and stronger than its own no reading. A coin toss is
# not an invitation to put a confirmation button under every reply.
MIN_YES = 0.6
MAX_REPLY_CHARS = 6000

CRITERIA = {
    YES: "The reply leaves a next action or unfinished task the user could approve by replying yes, proceed, go ahead or say the word.",
    NO: "The reply is complete, asks for information, or offers no action waiting on the user's approval.",
}

INSTRUCTIONS = (
    "Judge the reply as a whole. Count an action only if it is still undone and "
    "the user could confirm it with a bare yes, proceed, go ahead or say the word. "
    "Count unfinished tasks the reply says it can finish on that confirmation. "
    "Do not count a completed report, a pure answer, a request for information, "
    "or a choice already drawn as Next Steps chips."
)


def state_for(text: str) -> str:
    """The classifier's shared state: the rule, then the reply under it."""
    reply = str(text or "").strip()
    if len(reply) > MAX_REPLY_CHARS:
        reply = reply[:MAX_REPLY_CHARS].rstrip() + "\n[reply truncated]"
    return (
        "The assistant just finished a reply. Decide whether it proposes a next "
        "action to follow this, or unfinished tasks the user can trigger by "
        "agreeing.\n\nThe reply:\n" + (reply or "(empty)")
    )


def questions() -> dict[str, dict]:
    """One typed choice question about the reply."""
    return {
        "q1": {
            "type": "choice",
            "instructions": INSTRUCTIONS,
            "criteria": dict(CRITERIA),
        }
    }


def _answers_from(result: object) -> dict | None:
    """The answers map out of a dispatch result, which arrives as a JSON string."""
    payload = result
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except (TypeError, ValueError):
            return None
    if not isinstance(payload, dict) or payload.get("ok") is False:
        return None
    answers = payload.get("answers")
    return answers if isinstance(answers, dict) and answers else None


def _probability(answer: object, label: str) -> float | None:
    if not isinstance(answer, dict):
        return None
    probabilities = answer.get("probabilities")
    if not isinstance(probabilities, dict):
        return None
    value = probabilities.get(label)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def wants_proceed(dispatch, text: str) -> bool:
    """Whether a classifier says the reply leaves a confirmable action.

    A missing classifier, a malformed answer, or a yes that does not clear the
    bar all mean no chip. The reply is never modified by a failed probe.
    """
    if not str(text or "").strip():
        return False
    args = {"state": state_for(text), "questions": questions()}
    for name in RANKERS:
        try:
            answers = _answers_from(dispatch(name, args))
        except Exception:  # a broken classifier must not cost the reply
            continue
        if not answers:
            continue
        yes = _probability(answers.get("q1"), YES)
        no = _probability(answers.get("q1"), NO)
        if yes is None or yes < MIN_YES:
            return False
        return no is None or yes > no
    return False

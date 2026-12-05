from __future__ import annotations

import json
import unittest

import proceed
from offers import directive


REPLY = "I can push the branch and open the PR once you're ready."


def envelope(yes: float, no: float, ok: bool = True) -> str:
    return json.dumps({
        "ok": ok,
        "answers": {"q1": {"type": "choice", "probabilities": {"yes": yes, "no": no}}},
    })


def dispatcher(result, log=None):
    def dispatch(name, args):
        if log is not None:
            log.append((name, args))
        if isinstance(result, Exception):
            raise result
        return result
    return dispatch


class PayloadTest(unittest.TestCase):
    def test_state_names_the_reply_and_the_question(self):
        state = proceed.state_for(REPLY)
        self.assertIn("unfinished tasks", state)
        self.assertIn(REPLY, state)
        self.assertIn("still", proceed.INSTRUCTIONS)

    def test_one_typed_choice_question(self):
        questions = proceed.questions()
        self.assertEqual(list(questions), ["q1"])
        self.assertEqual(questions["q1"]["type"], "choice")
        self.assertEqual(sorted(questions["q1"]["criteria"]), ["no", "yes"])

    def test_a_long_reply_is_truncated_for_the_classifier(self):
        state = proceed.state_for("x" * 9000)
        self.assertIn("reply truncated", state)
        self.assertLess(len(state), proceed.MAX_REPLY_CHARS + 400)


class VerdictTest(unittest.TestCase):
    def test_a_clear_yes_produces_the_chip(self):
        log = []
        self.assertTrue(proceed.wants_proceed(dispatcher(envelope(0.88, 0.09), log), REPLY))
        self.assertEqual(log[0][0], "nerve_assess")
        self.assertIn("q1", log[0][1]["questions"])

    def test_a_weak_yes_does_not(self):
        self.assertFalse(proceed.wants_proceed(dispatcher(envelope(0.51, 0.2)), REPLY))

    def test_a_tie_with_no_does_not(self):
        self.assertFalse(proceed.wants_proceed(dispatcher(envelope(0.7, 0.7)), REPLY))

    def test_no_classifier_or_a_broken_one_is_silent(self):
        self.assertFalse(proceed.wants_proceed(dispatcher(RuntimeError("missing")), REPLY))
        self.assertFalse(proceed.wants_proceed(dispatcher("not json"), REPLY))
        self.assertFalse(proceed.wants_proceed(dispatcher(envelope(0.9, 0.05, ok=False)), REPLY))
        self.assertFalse(proceed.wants_proceed(dispatcher(envelope(0.9, 0.05)), ""))

    def test_the_old_classifier_name_is_accepted(self):
        log = []
        def dispatch(name, args):
            log.append(name)
            if name == "nerve_assess":
                raise RuntimeError("not loaded")
            return envelope(0.9, 0.05)
        self.assertTrue(proceed.wants_proceed(dispatch, REPLY))
        self.assertEqual(log, ["nerve_assess", "jev_assess"])

    def test_a_boolean_is_not_a_probability(self):
        result = json.dumps({"ok": True, "answers": {"q1": {"probabilities": {"yes": True, "no": 0.1}}}})
        self.assertFalse(proceed.wants_proceed(dispatcher(result), REPLY))


class DirectiveTest(unittest.TestCase):
    def test_the_mark_rides_the_directive(self):
        self.assertEqual(
            directive(["Proceed"], multi=False, proceed=True),
            '::nextsteps{proceed="1" q1="Proceed"}',
        )

    def test_the_mark_is_off_by_default(self):
        self.assertNotIn("proceed", directive(["Proceed"], multi=False))


if __name__ == "__main__":
    unittest.main()

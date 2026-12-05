"""The grilling interview's agent half: validation, directive, pending store and hook."""

from __future__ import annotations

import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from grill import (  # noqa: E402
    MAX_BODY_CHARS,
    MAX_CHOICES,
    MAX_QUESTIONS,
    NEXT_STEPS_GRILL_SCHEMA,
    PendingGrill,
    attach,
    clean,
    directive,
    final_post,
    handler,
    stamp_session,
)


def question(text, **kwargs):
    out = {"text": text}
    out.update(kwargs)
    return out


class CleanTest(unittest.TestCase):
    def test_choices_make_a_choice_question_and_no_choices_an_open_one(self):
        out = clean([question("Keep or rewrite?", choices=["Keep", "Rewrite"]), question("Why?")])
        self.assertEqual(out[0]["kind"], "c")
        self.assertEqual(out[0]["choices"], ["Keep", "Rewrite"])
        self.assertEqual(out[1]["kind"], "o")
        self.assertEqual(out[1]["choices"], [])

    def test_values_are_safe_to_put_in_a_directive_attribute(self):
        out = clean([question('  What "broke" {here}? ', choices=["A|B", "C"])])
        self.assertEqual(out[0]["text"], "What 'broke' (here)?")
        self.assertEqual(out[0]["choices"], ["A/B", "C"])

    def test_up_to_ten_questions_and_eight_choices(self):
        letters = ["a", "b", "c", "d", "e", "f", "g", "h", "i"]
        out = clean([question("Q%d" % i, choices=letters) for i in range(12)])
        self.assertEqual(len(out), MAX_QUESTIONS)
        self.assertEqual(MAX_CHOICES, 8)
        self.assertEqual(len(out[0]["choices"]), MAX_CHOICES)

    def test_one_choice_is_not_a_choice_question(self):
        out = clean([question("Keep it?", choices=["Keep"])])
        self.assertEqual(out[0]["kind"], "o")

    def test_recommended_and_risky_are_clamped_to_real_positions(self):
        out = clean(
            [
                question("Pick", choices=["A", "B"], recommended=[1, 2, 9], risky="2"),
                question("Open", recommended=True, risky=[1, 4]),
            ]
        )
        self.assertEqual(out[0]["recommended"], [1, 2])
        self.assertEqual(out[0]["risky"], [2])
        self.assertEqual(out[1]["recommended"], [1])
        self.assertEqual(out[1]["risky"], [1])

    def test_an_empty_interview_is_refused(self):
        for bad in (None, {}, [], [question("  ")]):
            with self.assertRaises(ValueError):
                clean(bad)
        self.assertEqual(clean("What now?")[0]["text"], "What now?")


class DirectiveTest(unittest.TestCase):
    def test_choice_and_open_attributes(self):
        text = directive(
            clean(
                [
                    question("Keep or rewrite?", choices=["Keep", "Rewrite"], recommended=[1], risky=[2]),
                    question("What breaks?", risky=True),
                ]
            )
        )
        self.assertTrue(text.startswith("::grill{"))
        self.assertIn('q1="Keep or rewrite?"', text)
        self.assertIn('k1="c"', text)
        self.assertIn('o1="Keep|Rewrite"', text)
        self.assertIn('y1="1"', text)
        self.assertIn('r1="2"', text)
        self.assertIn('q2="What breaks?"', text)
        self.assertIn('k2="o"', text)
        self.assertIn('r2="1"', text)
        self.assertNotIn("\n", text)

    def test_eight_choice_questions_are_trimmed_whole_not_mid_choice(self):
        choices = [chr(ord("a") + i) * 40 for i in range(9)]
        questions = clean(
            [question("Q%d %s" % (i, "x" * 60), choices=choices) for i in range(10)]
        )
        text = directive(questions)
        self.assertLessEqual(len(text) - len("::grill{}"), MAX_BODY_CHARS)
        self.assertIn("|".join(choices[:8]), text, "the first question keeps all eight choices")
        self.assertNotIn("|".join(choices[:9]), text, "the ninth choice never reaches the directive")
        self.assertNotIn('q10="', text, "a question that does not fit is dropped whole")

    def test_ten_full_questions_stay_under_cores_brace_cap(self):
        import grill

        text = directive(clean([question("Q%d %s" % (i, "x" * 90)) for i in range(10)]), sid="a" * 12)
        self.assertLessEqual(len(text) - len("::grill{}"), MAX_BODY_CHARS)
        self.assertIn('q10="', text)
        original = grill.MAX_BODY_CHARS
        try:
            grill.MAX_BODY_CHARS = 120
            trimmed = directive(clean([question("Q%d" % i) for i in range(10)]))
            self.assertIn('q1="', trimmed)
            self.assertNotIn('q9="', trimmed)
        finally:
            grill.MAX_BODY_CHARS = original

    def test_session_stamp_is_idempotent_and_hashed(self):
        text = directive(clean([question("Q")]))
        stamped = stamp_session(text, "session-secret-id")
        self.assertIn('sid="', stamped)
        self.assertNotIn("session-secret-id", stamped)
        self.assertEqual(stamp_session(stamped, "session-secret-id"), stamped)
        self.assertEqual(stamp_session(text, ""), text)


class PendingTest(unittest.TestCase):
    def test_one_interview_per_session_consumed_once(self):
        store = PendingGrill(clock=lambda: 100.0)
        qs = clean([question("Q")])
        store.put("s1", qs)
        self.assertEqual(store.take("s1"), qs)
        self.assertIsNone(store.take("s1"))

    def test_expired_and_forgotten_registrations_are_dropped(self):
        clock = [0.0]
        store = PendingGrill(ttl=10, clock=lambda: clock[0])
        store.put("s1", clean([question("Q")]))
        clock[0] = 20.0
        self.assertIsNone(store.take("s1"))
        store.put("s2", clean([question("Q")]))
        store.forget("s2")
        self.assertIsNone(store.take("s2"))


class HookTest(unittest.TestCase):
    def test_attach_appends_once_on_desktop_and_consumes(self):
        store = PendingGrill()
        store.put("s1", clean([question("Q")]))
        out = attach("Done.", "s1", platform="local", pending=store)
        self.assertTrue(out.startswith("Done.\n\n::grill{"))
        self.assertIsNone(attach("Next.", "s1", platform="local", pending=store))

    def test_attach_drops_the_registration_off_desktop(self):
        store = PendingGrill()
        store.put("s1", clean([question("Q")]))
        self.assertIsNone(attach("Done.", "s1", platform="telegram", pending=store))
        self.assertIsNone(store.take("s1"))

    def test_a_written_directive_wins_over_a_registration(self):
        store = PendingGrill()
        store.put("s1", clean([question("Q")]))
        reply = "Done.\n\n::grill{q1=\"Written\"}"
        self.assertIsNone(attach(reply, "s1", platform="local", pending=store))


class HandlerTest(unittest.TestCase):
    def test_registers_and_reports_the_question_counts(self):
        store = PendingGrill()
        out = handler(store)(
            {"questions": [question("A", choices=["x", "y"]), question("B")]}, session_id="s1"
        )
        self.assertIn("2 questions (1 choice, 1 open)", out)
        self.assertEqual(len(store.take("s1")), 2)

    def test_bad_input_registers_nothing(self):
        store = PendingGrill()
        out = handler(store)({"questions": []}, session_id="s1")
        self.assertIn("not registered", out)
        self.assertIsNone(store.take("s1"))

    def test_schema_caps_each_question_at_eight_choices(self):
        choices = NEXT_STEPS_GRILL_SCHEMA["parameters"]["properties"]["questions"]
        choices = choices["items"]["properties"]["choices"]
        self.assertEqual(choices["maxItems"], 8)

    def test_schema_caps_the_interview_at_ten_questions(self):
        self.assertEqual(NEXT_STEPS_GRILL_SCHEMA["name"], "next_steps_grill")
        self.assertEqual(
            NEXT_STEPS_GRILL_SCHEMA["parameters"]["properties"]["questions"]["maxItems"],
            MAX_QUESTIONS,
        )


class FinalPostTest(unittest.TestCase):
    def test_every_question_appears_once_with_an_answer_or_a_skipped_marker(self):
        qs = clean([question("Keep or rewrite?"), question("Why?"), question("When?")])
        post = final_post(
            qs,
            {0: {"skipped": False, "value": "Rewrite"}, 1: {"skipped": True}, 2: {}},
        )
        self.assertEqual(
            post,
            "1. Keep or rewrite?: Rewrite\n2. Why?: skipped\n3. When?: skipped",
        )


if __name__ == "__main__":
    unittest.main()

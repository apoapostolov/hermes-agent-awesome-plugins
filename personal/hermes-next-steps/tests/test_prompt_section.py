"""The prompt section has to survive the host's cap, or it is dropped whole.

Hermes applies its own limit to the text a plugin registers and skips an oversized
section instead of truncating it. On a machine with a decision classifier the section
reached 2,335 characters against a 2,200 cap and vanished, so the rule that makes a
reply end in chips never reached the model.
"""

import unittest

import prompt_section as ps


class FitsTheHostCap(unittest.TestCase):
    def test_every_combination_stays_inside_the_declared_cap(self):
        for grill in (False, True):
            for proceed in (False, True):
                for recommends in (False, True):
                    for risk in (False, True):
                        text = ps.chips_rule({"platform": "local"}, recommends, risk, proceed, grill)
                        self.assertLessEqual(len(text), ps.MAX_CHARS, (grill, proceed, recommends, risk, len(text)))

    def test_the_cap_sits_under_the_host_limit(self):
        self.assertLess(ps.MAX_CHARS, 2200)

    def test_optional_paragraphs_go_before_the_rule(self):
        original = ps.MAX_CHARS
        try:
            ps.MAX_CHARS = len(ps.DESKTOP) + 40
            text = ps.chips_rule({"platform": "local"}, True, True)
        finally:
            ps.MAX_CHARS = original
        self.assertLessEqual(len(text), len(ps.DESKTOP) + 40)
        self.assertTrue(text.startswith(ps.DESKTOP[:80]))
        self.assertNotIn("RISKY pill", text)

    def test_other_surfaces_are_told_to_offer_a_list(self):
        self.assertEqual(ps.chips_rule({}), ps.OTHER)
        self.assertEqual(ps.chips_rule({"platform": "telegram"}), ps.OTHER)

    def test_the_rule_names_the_tool_and_the_directive(self):
        text = ps.chips_rule({"platform": "local"}, True, False)
        for needle in (
            "next_steps", "::nextsteps", "multi=false", "alternates", "recommend=true", 'rec="1,3"',
            "One brace pair only", "2048", "One block per reply", "A numbered list in earlier turns",
        ):
            self.assertIn(needle, text)


class PublishesItsSizes(unittest.TestCase):
    def test_prompt_texts_covers_every_shape_and_stays_under_the_cap(self):
        variants = ps.prompt_texts()
        self.assertEqual(len(variants), 18)
        self.assertEqual(len({label for label, _ in variants}), 18)
        by_label = dict(variants)
        for label, text in variants:
            self.assertLessEqual(len(text), ps.MAX_CHARS, (label, len(text)))
            self.assertTrue(text.strip(), label)
            self.assertLess(len(text), 2200, label)  # the host drops an overlong section whole
        for label, text in variants:
            if "+no-grill" in label:
                self.assertNotIn("grill", text.lower(), label)
        self.assertTrue(any(
            "next_steps_grill" in text
            for label, text in variants
            if label.startswith("desktop") and "+no-grill" not in label
        ))
        self.assertNotIn("grill", by_label["other surfaces"].lower())
        self.assertIn("::grill", by_label["other surfaces+grill"])
        self.assertIn("sharp questions", by_label["other surfaces+grill"])

    def test_the_desktop_variant_is_the_rule_and_not_the_fallback(self):
        by_label = dict(ps.prompt_texts())
        self.assertIn("Call next_steps with", by_label["desktop"])
        self.assertNotIn("Call next_steps with", by_label["other surfaces"])
        self.assertNotIn("::nextsteps\(q1", by_label["other surfaces"].replace("{", "("))


class NormalRange(unittest.TestCase):
    def test_prompt_asks_for_two_to_six_while_schemas_keep_eight(self):
        self.assertIn("Call next_steps with 2 to 6 imperative options", ps.DESKTOP)
        self.assertNotIn("2 to 8", ps.DESKTOP)

        from chips import MAX_OPTIONS, NEXT_STEPS_SCHEMA
        from grill import MAX_CHOICES, NEXT_STEPS_GRILL_SCHEMA
        from offers import _MAX_ALT_GROUPS

        self.assertEqual(MAX_OPTIONS, 8)
        self.assertEqual(MAX_CHOICES, 8)
        self.assertEqual(_MAX_ALT_GROUPS, 8)
        props = NEXT_STEPS_SCHEMA["parameters"]["properties"]
        self.assertEqual(props["options"]["maxItems"], 8)
        self.assertEqual(props["alternates"]["maxItems"], 8)
        desc = NEXT_STEPS_SCHEMA["description"]
        self.assertIn("Pass 2 to 6 imperative options", desc)
        self.assertIn("up to 8 only when a grilling question", desc)

        choice = NEXT_STEPS_GRILL_SCHEMA["parameters"]["properties"]["questions"]["items"]["properties"]["choices"]
        self.assertEqual(choice["maxItems"], 8)
        self.assertIn("Two to eight", choice["description"])


if __name__ == "__main__":
    unittest.main()

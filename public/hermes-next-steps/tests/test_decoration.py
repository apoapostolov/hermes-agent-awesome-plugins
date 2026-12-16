"""Heading, free-text row and per-option tags: authored once, rendered many ways.

The trip from a tool call or directive through the hook into the renderer is where
these attributes get lost. These tests pin the builder and the parser, not the CSS.
"""

import unittest

import chips
import offers


class DirectiveBuilder(unittest.TestCase):
    def test_all_three_attributes_share_one_brace_pair(self):
        line = offers.directive(
            ["Push", "Tag"],
            title="Release steps",
            other=True,
            other_label="Type your own…",
            tags=["best:recommended", "slow:~10 min"],
        )
        self.assertEqual(line.count("{"), 1)
        self.assertEqual(line.count("}"), 1)
        self.assertIn('title="Release steps"', line)
        self.assertIn('other="1"', line)
        self.assertIn('otherlabel="Type your own…"', line)
        self.assertIn('tags="1:best:recommended; 2:slow:~10 min"', line)

    def test_decoration_is_capped_and_sanitised(self):
        line = offers.directive(
            ["Push", "Tag"],
            title='A "quote" and {' * 40,
            other=True,
            other_label="x" * 100,
            tags=["risk:" + "t" * 80],
        )
        body = line.split("{", 1)[1].rsplit("}", 1)[0]
        self.assertEqual(line.count("{"), 1)
        self.assertEqual(line.count("}"), 1)
        title = body.split('title="')[1].split('"')[0]
        self.assertLessEqual(len(title), offers.MAX_TITLE)
        self.assertNotIn('"quote"', line)
        tag_text = body.split('tags="')[1].split('"')[0].split(":", 1)[1]
        self.assertLessEqual(len(tag_text), offers.MAX_TAG)


class TagParsing(unittest.TestCase):
    def test_string_entries_land_on_their_chip(self):
        self.assertEqual(
            offers.parse_tags("1:best:recommended; 3:slow:~10 min", 3),
            ["recommended", "", "~10 min"],
        )

    def test_first_entry_wins_and_garbage_is_ignored(self):
        self.assertEqual(
            offers.parse_tags("2:new:first; 2:old:second; 9:new:ignored; nope", 2),
            ["", "first"],
        )

    def test_a_tool_list_is_padded_to_the_option_count(self):
        self.assertEqual(offers.parse_tags(["new"], 3), ["new", "", ""])


class ToolChannel(unittest.TestCase):
    def test_registration_carries_the_new_attributes_into_the_directive(self):
        store = chips.Pending()
        handler = chips.handler(store)
        reply = handler(
            {
                "options": ["Push", "Tag"],
                "title": "Choose",
                "other": True,
                "otherLabel": "Something else",
                "tags": ["best:recommended", "slow:~10 min"],
                "recommend": False,
            },
            session_id="s1",
        )
        self.assertIn("titled", reply)
        self.assertIn("free-text row", reply)
        line = chips.attach("Done.", "s1", platform="desktop", pending=store)
        self.assertIn('title="Choose"', line)
        self.assertIn('otherlabel="Something else"', line)
        self.assertIn('tags="1:best:recommended; 2:slow:~10 min"', line)


if __name__ == "__main__":
    unittest.main()

"""The directive body bound protects the options, not the decoration around them.

A body over the renderer's cap used to survive the hook and get truncated at parse
time, which could cut an option in half. The bound drops display-only attributes in
a fixed order and leaves a list of options alone when the options themselves are
too long.
"""

import unittest

import offers


class BoundBody(unittest.TestCase):
    def test_drops_decoration_before_it_drops_an_option(self):
        title = "t" * 300
        subtitle = 'd1="' + "s" * 2200 + '"'
        text = '::nextsteps{title="%s" q1="Push" q2="Open the PR" %s}' % (title, subtitle)
        out = offers.bound_body(text)
        body = out.split("{", 1)[1].rsplit("}", 1)[0]
        self.assertLessEqual(len(body), offers.MAX_BODY)
        self.assertIn('q1="Push"', out)
        self.assertIn('q2="Open the PR"', out)
        self.assertNotIn("s" * 2200, out)
        # Only the decoration that had to go is dropped: the title still fits.
        self.assertIn("title=", out)

    def test_a_list_of_options_alone_is_never_truncated(self):
        label = "x" * 2000
        text = '::nextsteps{q1="%s" q2="Second"}' % label
        self.assertEqual(offers.bound_body(text), text)

    def test_is_idempotent(self):
        text = '::nextsteps{title="%s" q1="Push" q2="Open the PR"}' % ("t" * 2100)
        once = offers.bound_body(text)
        self.assertEqual(offers.bound_body(once), once)

    def test_prose_and_other_directives_are_untouched(self):
        text = 'Done.\n\n::grill{q1="%s"}' % ("q" * 2200)
        self.assertEqual(offers.bound_body(text), text)

    def test_every_directive_in_a_reply_is_bounded(self):
        long = 'd1="' + "s" * 2200 + '"'
        text = '::nextsteps{q1="One" %s}\n\n::nextsteps{q2="Two" %s}' % (long, long)
        out = offers.bound_body(text)
        self.assertEqual(out.count("q1="), 1)
        self.assertEqual(out.count("q2="), 1)
        self.assertNotIn("s" * 2200, out)


if __name__ == "__main__":
    unittest.main()

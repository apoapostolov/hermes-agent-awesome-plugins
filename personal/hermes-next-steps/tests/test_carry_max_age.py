"""carrymax: the agent half stamps the maximum prompt age for carried chips."""

import unittest

import offers


class StampCarryMaxAgeTest(unittest.TestCase):
    def test_default_stamps_a_two_prompt_maximum(self):
        out = offers.stamp_carry('Done.', platform='desktop')
        self.assertIn('carrymax="2"', out)

    def test_the_setting_value_is_stamped(self):
        out = offers.stamp_carry('Done.', platform='desktop', max_age=5)
        self.assertIn('carrymax="5"', out)

    def test_an_existing_directive_gets_the_maximum(self):
        out = offers.stamp_carry('::nextsteps{q1="A"}', platform='desktop', max_age=3)
        self.assertIn('carry="1"', out)
        self.assertIn('carrymax="3"', out)

    def test_a_changed_setting_replaces_an_old_maximum(self):
        old = '::nextsteps{carry="1" carrymax="8" q1="A"}'
        out = offers.stamp_carry(old, platform='desktop', max_age=2)
        self.assertIn('carrymax="2"', out)
        self.assertNotIn('carrymax="8"', out)

    def test_an_out_of_range_maximum_is_clamped(self):
        self.assertIn('carrymax="1"', offers.stamp_carry('Done.', platform='desktop', max_age=0))
        self.assertIn('carrymax="12"', offers.stamp_carry('Done.', platform='desktop', max_age=99))


class StripCarryMaxAgeTest(unittest.TestCase):
    def test_setting_off_removes_both_marks(self):
        out = offers.strip_carry('::nextsteps{carry="1" carrymax="2" q1="A"}')
        self.assertNotIn('carry="', out)
        self.assertNotIn('carrymax=', out)
        self.assertIn('q1="A"', out)

    def test_a_mark_only_directive_is_dropped_with_both_marks(self):
        out = offers.strip_carry('Done.\n\n::nextsteps{carry="1" carrymax="2"}')
        self.assertEqual(out, 'Done.')


if __name__ == '__main__':
    unittest.main()

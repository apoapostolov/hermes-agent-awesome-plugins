"""The outbound guard repairs emit errors and keeps non-desktop replies readable.

The failures worth catching: stray attributes under a chip card, directive source
text on Telegram, a display-only heading leaking into a numbered list, and a guard
exception swallowing the reply.
"""

import unittest

import outbound


class Repair(unittest.TestCase):
    def test_folds_attributes_left_after_a_premature_brace(self):
        text = 'Done.\n\n::nextsteps{q1="Push it"} title="Next" d2="slow"'
        out = outbound.repair_directives(text)
        self.assertIn('::nextsteps{q1="Push it" title="Next" d2="slow"}', out)
        self.assertNotIn('} title=', out)

    def test_no_directive_and_a_valid_one_are_untouched(self):
        text = '::nextsteps{q1="Push it" title="Next"}\n\nDone.'
        self.assertEqual(outbound.repair_directives(text), text)
        self.assertEqual(outbound.repair_directives("Just prose."), "Just prose.")

    def test_repairs_every_block_in_a_reply(self):
        text = '::nextsteps{q1="One"} title="A"\n\n::nextsteps{q2="Two"} title="B"'
        out = outbound.repair_directives(text)
        self.assertEqual(out.count("title="), 2)
        self.assertNotIn("} title=", out)

    def test_consumes_stray_closing_braces(self):
        self.assertEqual(
            outbound.repair_directives('X\n::nextsteps{q1="a" q2="b"}}'),
            'X\n::nextsteps{q1="a" q2="b"}',
        )
        self.assertEqual(
            outbound.repair_directives('::nextsteps{q1="a"}}}'),
            '::nextsteps{q1="a"}',
        )
        self.assertEqual(
            outbound.repair_directives('::nextsteps{q1="a"} }'),
            '::nextsteps{q1="a"}',
        )

    def test_consumes_braces_and_attributes_in_either_order(self):
        for text in (
            '::nextsteps{q1="a"} title="Next"}}',
            '::nextsteps{q1="a"}} title="Next"',
            '::nextsteps{q1="a"}} title="Next"}}',
            '::nextsteps{q1="a"}} title="Next"} }',
        ):
            self.assertEqual(
                outbound.repair_directives(text),
                '::nextsteps{q1="a" title="Next"}',
            )
        self.assertEqual(
            outbound.repair_directives('::nextsteps{q1="a"} } }'),
            '::nextsteps{q1="a"}',
        )


class ChannelRender(unittest.TestCase):
    def test_desktop_keeps_the_directive(self):
        text = '::nextsteps{q1="Push it" q2="Open the PR"}'
        for platform in ("local", "desktop", "Desktop"):
            self.assertEqual(outbound.render_for_channel(text, platform), text)

    def test_other_surfaces_get_a_numbered_list_without_display_attributes(self):
        text = (
            '::nextsteps{title="Next" q1="Push it" q2="Open the PR" '
            'd2="slow" rec="1" risky="2" sid="abc" tags="1:best:go"}'
        )
        out = outbound.render_for_channel(text, platform="telegram")
        self.assertNotIn("::nextsteps", out)
        self.assertEqual(out.splitlines(), ["Next", "1. Push it", "2. Open the PR"])

    def test_a_directive_with_no_options_is_never_blanked(self):
        text = '::nextsteps{title="Nothing here"}'
        self.assertEqual(outbound.render_for_channel(text, platform="telegram"), text)

    def test_grill_and_prose_are_untouched(self):
        text = '::grill{q1="Why?"}\n\n::nextsteps{q1="Push it"}'
        out = outbound.render_for_channel(text, platform="cli")
        self.assertIn('::grill{q1="Why?"}', out)
        self.assertEqual(out.count("1. Push it"), 1)

    def test_attribute_keys_are_read_case_insensitively(self):
        text = '::nextsteps{Title="Next" Q1="Push it"}'
        out = outbound.render_for_channel(text, platform="telegram")
        self.assertEqual(out.splitlines(), ["Next", "1. Push it"])

    def test_a_mobile_turn_renders_a_list_even_on_desktop(self):
        text = 'X\n::nextsteps{q1="Push it" q2="Open the PR"}'
        out = outbound.render_for_channel(text, platform="desktop", mobile=True)
        self.assertEqual(out, "X\n1. Push it\n2. Open the PR")


class HookIntegration(unittest.TestCase):
    def setUp(self):
        import importlib.util
        import pathlib
        import sys

        root = pathlib.Path(__file__).resolve().parents[1]
        spec = importlib.util.spec_from_file_location(
            "next_steps_outbound", root / "__init__.py", submodule_search_locations=[str(root)]
        )
        self.module = importlib.util.module_from_spec(spec)
        sys.modules["next_steps_outbound"] = self.module
        spec.loader.exec_module(self.module)

        class Ctx:
            def __init__(self):
                self.hooks = {}

            def register_system_prompt_section(self, *args, **kwargs):
                pass

            def register_skill(self, *args, **kwargs):
                pass

            def register_tool(self, *args, **kwargs):
                pass

            def register_hook(self, name, callback):
                self.hooks[name] = callback

            def get_config(self, key, default=None):
                return default

            def has_plugin(self, plugin_id):
                return False

            def dispatch_tool(self, *args, **kwargs):
                raise RuntimeError("no classifier")

        ctx = Ctx()
        self.ctx = ctx
        self.module.register(ctx)
        self.hook = ctx.hooks["transform_llm_output"]

    def test_hook_repairs_on_desktop_and_renders_on_telegram(self):
        text = '::nextsteps{q1="Push it"} title="Next"'
        desktop = self.hook(response_text=text, platform="desktop", session_id="s")
        self.assertIn('title="Next"', desktop)
        self.assertNotIn("} title=", desktop)
        telegram = self.hook(response_text=text, platform="telegram", session_id="s")
        self.assertEqual(telegram, "Next\n1. Push it")

    def test_hook_uses_the_submitting_client_for_desktop_turns(self):
        text = '::nextsteps{q1="Push it" q2="Open the PR"}'
        self.ctx.turn_client = lambda: {"kind": "mobile"}
        self.assertEqual(
            self.hook(response_text=text, platform="desktop", session_id="m"),
            "1. Push it\n2. Open the PR",
        )
        self.ctx.turn_client = lambda: {"name": "hermes-mobile-android"}
        self.assertEqual(
            self.hook(response_text=text, platform="local", session_id="m"),
            "1. Push it\n2. Open the PR",
        )
        del self.ctx.turn_client
        self.assertIn("::nextsteps", self.hook(response_text=text, platform="desktop", session_id="d"))
        self.ctx.turn_client = lambda: (_ for _ in ()).throw(RuntimeError("probe"))
        self.assertIn("::nextsteps", self.hook(response_text=text, platform="desktop", session_id="d"))

    def test_hook_trusts_a_desktop_client_over_the_platform_label(self):
        text = '::nextsteps{q1="Push it" q2="Open the PR"}'
        for kind in ("desktop", "webapp"):
            self.ctx.turn_client = lambda kind=kind: {"kind": kind}
            out = self.hook(response_text=text, platform="telegram", session_id="c") or ""
            self.assertIn("::nextsteps", out, kind)
            self.assertNotIn("1. Push it", out, kind)
        self.ctx.turn_client = lambda: {"kind": "unknown"}
        out = self.hook(response_text=text, platform="telegram", session_id="c") or ""
        self.assertNotIn("::nextsteps", out)
        self.assertIn("1. Push it", out)

    def test_a_guard_exception_delivers_the_original_reply(self):
        text = '::nextsteps{q1="Push it"}'
        original = self.module.repair_directives
        try:
            self.module.repair_directives = lambda value: (_ for _ in ()).throw(RuntimeError("guard"))
            with self.assertLogs(level="WARNING"):
                self.assertIsNone(self.hook(response_text=text, platform="desktop", session_id="s"))
        finally:
            self.module.repair_directives = original


if __name__ == "__main__":
    unittest.main()

"""carry_over off must remove a carry mark the model wrote into the directive."""

import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "next_steps", ROOT / "__init__.py", submodule_search_locations=[str(ROOT)]
)
plugin = importlib.util.module_from_spec(spec)
sys.modules["next_steps"] = plugin
spec.loader.exec_module(plugin)


class Ctx:
    def __init__(self, config=None):
        self.config = config or {}
        self.hooks = {}

    def get_config(self, key, default=None):
        return self.config.get(key, default)

    def register_hook(self, name, callback):
        self.hooks[name] = callback

    def register_system_prompt_section(self, *args, **kwargs):
        pass

    def register_skill(self, *args, **kwargs):
        pass

    def register_tool(self, *args, **kwargs):
        pass

    def has_plugin(self, plugin_id):
        return False

    def dispatch_tool(self, *args, **kwargs):
        raise RuntimeError("no classifier")


def transform(ctx):
    plugin.register(ctx)
    return ctx.hooks["transform_llm_output"]


class CarrySettingTest(unittest.TestCase):
    def test_setting_off_strips_a_model_written_carry_mark(self):
        reply = 'Done.\n\n::nextsteps{carry="1" q1="A" q2="B"}'
        out = transform(Ctx())(
            response_text=reply, platform="local", session_id="local-abc"
        )
        self.assertNotIn('carry="1"', out)
        self.assertIn('q1="A" q2="B"', out)

    def test_setting_off_drops_a_mark_only_directive(self):
        reply = 'Done.\n\n::nextsteps{carry="1"}'
        out = transform(Ctx())(
            response_text=reply, platform="local", session_id="local-abc"
        )
        self.assertEqual(out, "Done.")

    def test_setting_on_still_stamps_the_mark(self):
        reply = 'Done.\n\n::nextsteps{q1="A" q2="B"}'
        out = transform(Ctx({"carry_over": True}))(
            response_text=reply, platform="local", session_id="local-abc"
        )
        self.assertIn('carry="1"', out)

    def test_a_label_containing_carry_equals_is_untouched(self):
        reply = 'Done.\n\n::nextsteps{q1="Configure carry=" q2="Keep defaults"}'
        out = transform(Ctx())(
            response_text=reply, platform="local", session_id="local-abc"
        )
        self.assertIn('q1="Configure carry="', out)
        self.assertIn('q2="Keep defaults"', out)
        self.assertNotIn('carry="1"', out)

    def test_every_directive_is_stripped(self):
        reply = (
            'Done.\n\n::nextsteps{carry="1" q1="A"}'
            '\n\n::nextsteps{carry="1"}'
        )
        out = transform(Ctx())(
            response_text=reply, platform="local", session_id="local-abc"
        )
        self.assertNotIn('carry="1"', out)
        self.assertIn('q1="A"', out)
        self.assertEqual(out.count("::nextsteps{"), 1)


if __name__ == "__main__":
    unittest.main()

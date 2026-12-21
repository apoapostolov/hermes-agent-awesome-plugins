"""The internal TypeSafe Jev client, with no dependency on another plugin's tools."""

from __future__ import annotations

import importlib.util
import json
import os
import pathlib
import sys
import types
import unittest
from unittest import mock

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load_client():
    spec = importlib.util.spec_from_file_location(
        "jev_client", ROOT / "jev_client.py", submodule_search_locations=[str(ROOT)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules["jev_client"] = module
    spec.loader.exec_module(module)
    return module


class ApiKeyTest(unittest.TestCase):
    def test_plugin_setting_wins_without_touching_the_host_scope(self):
        j = load_client()
        ctx = types.SimpleNamespace(get_config=lambda key, default: "***" if key == "jev_api_key" else default)
        with mock.patch.object(j, "host_secret_scope", side_effect=AssertionError("must not read scope")):
            self.assertEqual(j.api_key(ctx), "***")

    def test_key_comes_from_the_host_scope_when_no_setting_is_present(self):
        j = load_client()
        scope = types.SimpleNamespace(get_secret=lambda name, default: "***" if name == "TYPESAFE_API_KEY" else default)
        ctx = types.SimpleNamespace(get_config=lambda key, default: default)
        with mock.patch.object(j, "host_secret_scope", return_value=scope):
            self.assertEqual(j.api_key(ctx), "***")


class AskTest(unittest.TestCase):
    def test_ask_posts_one_typed_envelope_and_returns_answers(self):
        j = load_client()
        seen = {}
        answers = {"q1": {"probabilities": {"take it now": 0.8}, "type": "choice"}}

        def transport(url, headers, body, timeout):
            seen.update(url=url, headers=headers, body=body, timeout=timeout)
            return {"answers": answers, "model": "jev-latest"}

        questions = {"q1": {"type": "choice", "instructions": "Pick", "criteria": {"take it now": "yes"}}}
        result = j.ask({"state": "state text", "questions": questions}, api_key="***", transport=transport)

        self.assertEqual(result["answers"], answers)
        self.assertTrue(result["ok"])
        self.assertEqual(seen["url"], j.DEFAULT_ENDPOINT)
        self.assertEqual(seen["headers"]["Authorization"], "Bearer ***")
        self.assertEqual(json.loads(seen["body"])["model"], j.DEFAULT_MODEL)
        self.assertEqual(json.loads(seen["body"])["state"], "state text")
        self.assertEqual(json.loads(seen["body"])["questions"], questions)

    def test_ask_fails_closed_when_the_provider_omits_answers(self):
        j = load_client()
        with self.assertRaises(j.JevError):
            j.ask(
                {"state": "x", "questions": {"q1": {"type": "choice"}}},
                api_key="***",
                transport=lambda url, headers, body, timeout: {"model": "jev-latest"},
            )


class DispatcherTest(unittest.TestCase):
    def test_dispatcher_uses_the_internal_api_and_never_calls_ctx_dispatch_tool(self):
        j = load_client()
        ctx = types.SimpleNamespace(
            get_config=lambda key, default: "***" if key == "jev_api_key" else default,
            dispatch_tool=lambda name, args: (_ for _ in ()).throw(AssertionError("external tool used")),
        )
        calls = []
        answers = {"q1": {"probabilities": {"take it now": 0.9}, "type": "choice"}}

        def transport(url, headers, body, timeout):
            calls.append(json.loads(body))
            return {"answers": answers}

        dispatch = j.dispatcher(ctx, transport=transport)
        result = dispatch("nerve_assess", {"state": "s", "questions": {"q1": {"type": "choice"}}})

        self.assertEqual(result["answers"], answers)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["state"], "s")

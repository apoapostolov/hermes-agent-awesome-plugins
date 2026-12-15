"""Digest callback authorization tests for platform.py in both editions."""

from __future__ import annotations

import asyncio
import importlib.util
import json
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
EDITIONS = {
    "personal": REPO / "personal" / "rss-reader" / "platform.py",
    "public": REPO / "public" / "rss-reader" / "platform.py",
}

ARTICLES = [
    {
        "id": "art1",
        "title": "First story",
        "feed": "Demo feed",
        "url": "https://example.com/one",
    }
]


@pytest.fixture(params=sorted(EDITIONS))
def platform(request):
    path = EDITIONS[request.param]
    spec = importlib.util.spec_from_file_location(f"rss_reader_platform_{request.param}", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module._requesters.clear()
    yield module
    module._requesters.clear()


def _ack_collector():
    notes = []

    async def ack(note):
        notes.append(note)

    return notes, ack


def test_callback_rejects_a_sender_who_did_not_request_the_digest(platform):
    calls = []
    platform._enqueue_bridge = lambda action, payload: calls.append((action, payload))
    platform._remember_requester("telegram", "chat-1", "msg-1", "42")
    notes, ack = _ack_collector()
    asyncio.run(
        platform._on_callback(
            "rss:s:art1", "chat-1", "msg-1", ack, platform="telegram", actor_id="99"
        )
    )
    assert calls == []
    assert notes == ["Only the person who requested this digest can change it."]


def test_callback_admits_the_requester_and_acts(platform):
    calls = []
    platform._enqueue_bridge = lambda action, payload: calls.append((action, payload))
    platform._remember_requester("telegram", "chat-1", "msg-1", "42")
    notes, ack = _ack_collector()
    asyncio.run(
        platform._on_callback(
            "rss:s:art1", "chat-1", "msg-1", ack, platform="telegram", actor_id="42"
        )
    )
    assert calls == [("star", {"id": "art1", "saved": True})]
    assert notes == ["Saved to starred."]


def test_callback_is_denied_when_no_requester_was_recorded(platform):
    calls = []
    platform._enqueue_bridge = lambda action, payload: calls.append((action, payload))
    notes, ack = _ack_collector()
    asyncio.run(
        platform._on_callback(
            "rss:s:art1", "chat-1", "msg-1", ack, platform="telegram", actor_id="42"
        )
    )
    assert calls == []
    assert notes == ["Only the person who requested this digest can change it."]


def test_render_digest_without_actions_keeps_only_open_buttons(platform):
    text, buttons = platform._render_digest(ARTICLES, "unread", allow_actions=False)
    assert "First story" in text
    assert buttons == [[("Open", "", "https://example.com/one")]]
    text, buttons = platform._render_digest(ARTICLES, "unread", allow_actions=True)
    assert [label for label, _data, _url in buttons[0]] == ["Save", "Open", "Mute feed"]


def _post_digest(platform, monkeypatch, requester):
    posted = []

    def fake_session(name):
        return {
            "HERMES_SESSION_PLATFORM": "telegram",
            "HERMES_SESSION_CHAT_ID": "chat-1",
            "HERMES_SESSION_THREAD_ID": "",
            "HERMES_SESSION_USER_ID": requester,
        }.get(name, "")

    class Future:
        def result(self, timeout=None):
            return "msg-1"

    def fake_post(chat_id, thread_id, text, buttons):
        posted.append(buttons)
        return "msg-1"

    monkeypatch.setattr(platform, "_session", fake_session)
    monkeypatch.setattr(platform, "_run_bridge", lambda action, payload: json.dumps({"articles": ARTICLES}))
    monkeypatch.setattr(platform, "_senders", {"telegram": {"loop": object(), "post": fake_post}})
    monkeypatch.setattr(platform.asyncio, "run_coroutine_threadsafe", lambda coro, loop: Future())
    result = platform.post_digest("unread")
    assert "RSS digest posted" in result
    return posted


def test_post_digest_disables_action_buttons_when_requester_is_unknown(platform, monkeypatch):
    posted = _post_digest(platform, monkeypatch, "")
    assert posted == [[[("Open", "", "https://example.com/one")]]]
    assert platform._requesters == {}


def test_post_digest_records_requester_only_for_action_buttons(platform, monkeypatch):
    posted = _post_digest(platform, monkeypatch, "42")
    assert [label for label, _data, _url in posted[0][0]] == ["Save", "Open", "Mute feed"]
    assert platform._requester_allows("telegram", "chat-1", "msg-1", "42")
    assert not platform._requester_allows("telegram", "chat-1", "msg-1", "99")

"""Regressions for the review findings left open on the 1.1.0 release."""
import json
from contextlib import contextmanager

import pytest

from reddit import client, coordination, library, redaction, tools


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.delenv("REDDIT_CONFIG_FILE", raising=False)
    monkeypatch.delenv("REDDIT_TOKEN_FILE", raising=False)
    client.reset_session()
    yield tmp_path
    client.reset_session()


def source(name="t3_abc", text="Query planner and indexes"):
    return {"kind": "t3", "data": {"name": name, "title": "SQLite", "selftext": text, "author": "writer", "subreddit": "test"}}


def test_unreadable_credentials_count_as_absent(home):
    client.save_config({"client_id": "abc", "client_secret": "shh"})
    client.save_token({"refresh_token": "tok"})
    client.config_path().write_text(json.dumps({"client_secret": {"$fernet": "not-a-real-token"}}), encoding="utf-8")
    client.token_path().write_text(json.dumps({"refresh_token": {"$fernet": "not-a-real-token"}}), encoding="utf-8")
    assert client.load_config() == {}
    assert client.load_token() == {}
    client.save_config({"client_id": "replacement", "client_secret": "new"})
    client.save_token({"refresh_token": "replacement"})
    assert client.load_config()["client_id"] == "replacement"
    assert client.load_token()["refresh_token"] == "replacement"


def test_protect_credentials_reads_the_token_under_the_lock(monkeypatch):
    depth = {"n": 0}
    real = coordination.file_lock

    @contextmanager
    def recorder(path, timeout=20):
        with real(path, timeout):
            depth["n"] += 1
            try:
                yield
            finally:
                depth["n"] -= 1

    seen = []
    monkeypatch.setattr(client.coordination, "file_lock", recorder)
    monkeypatch.setattr(client, "load_token", lambda home=None: (seen.append(depth["n"]), {})[1])
    monkeypatch.setattr(client, "save_token", lambda token, home=None: None)
    client.protect_credentials(True)
    assert seen and seen[0] > 0


def test_request_slot_releases_the_lock_before_the_body(monkeypatch):
    depth = {"n": 0}
    real = coordination.file_lock

    @contextmanager
    def recorder(path, timeout=20):
        with real(path, timeout):
            depth["n"] += 1
            try:
                yield
            finally:
                depth["n"] -= 1

    monkeypatch.setattr(coordination, "file_lock", recorder)
    with coordination.request_slot("client"):
        assert depth["n"] == 0


def test_recorded_429_still_blocks_the_next_slot():
    with coordination.request_slot("client") as budget:
        budget.capture({"Retry-After": "120"}, status=429)
    with pytest.raises(RuntimeError, match="Shared Reddit"):
        with coordination.request_slot("client"):
            pytest.fail("early retry")


def test_redaction_leaves_prose_after_basic_alone():
    assert redaction.safe("SQLite basic tutorial") == "SQLite basic tutorial"
    assert "[redacted]" in redaction.safe("Authorization: Basic dXNlcjpwYXNzd29yZA==")
    assert "[redacted]" in redaction.safe("Bearer secret-canary")
    assert "secret-canary" not in redaction.safe("Bearer secret-canary")


class Offline:
    has_refresh_token = False

    def __init__(self, payload):
        self.payload = payload

    def info(self, names):
        return self.payload


def test_capture_keeps_the_cache_when_reddit_returns_no_listing(monkeypatch):
    store = library.Library("owner")
    store.upsert(source())
    monkeypatch.setattr(client, "session", lambda: Offline({}))
    result = json.loads(tools.reddit_library({"action": "capture", "target": "t3_abc", "account": "owner"}))
    assert result["ok"] is False
    assert store.get("t3_abc") is not None


def test_capture_annotates_with_the_hash_it_stored(monkeypatch):
    store = library.Library("owner")
    store.upsert(source())
    # The fetched source differs from the cached one, so a stale hash would be
    # rejected: the capture has to annotate with the hash it just stored.
    payload = {"data": {"children": [source(text="Query planner, changed source")]}}
    monkeypatch.setattr(client, "session", lambda: Offline(payload))
    seen = {}
    original = library.Library.annotate

    def spy(self, target, **kwargs):
        seen.update(kwargs)
        return original(self, target, **kwargs)

    monkeypatch.setattr(library.Library, "annotate", spy)
    result = json.loads(tools.reddit_library({"action": "capture", "target": "t3_abc", "account": "owner", "summary": "kept"}))
    assert result["ok"] is True
    stored = store.get("t3_abc")
    assert stored["body"] == "Query planner, changed source"
    assert seen["expected_hash"] == stored["content_hash"]
    assert stored["summary"] == "kept"


def test_upsert_reports_the_stored_hash():
    store = library.Library("owner")
    result = store.upsert(source())
    assert len(result["content_hash"]) == 64
    assert result["content_hash"] == store.get("t3_abc")["content_hash"]


def test_redaction_redacts_letter_only_credentials():
    assert "dXNlcjpwYXNz" not in redaction.safe("Authorization: Basic dXNlcjpwYXNz")
    assert "[redacted]" in redaction.safe("Authorization: Basic dXNlcjpwYXNz")
    assert redaction.safe("a body about basic training") == "a body about basic training"


def test_capture_keeps_the_cache_when_children_is_null(monkeypatch):
    store = library.Library("owner")
    store.upsert(source())
    monkeypatch.setattr(client, "session", lambda: Offline({"data": {"children": None}}))
    result = json.loads(tools.reddit_library({"action": "capture", "target": "t3_abc", "account": "owner"}))
    assert result["ok"] is False
    assert store.get("t3_abc") is not None


def test_an_older_response_does_not_move_the_pacing_deadline_backwards():
    first = coordination.reserve_slot("client")
    coordination.reserve_slot("client")
    path = coordination._slot_path("client")
    reserved = coordination.read_state(path)["next_at"]
    coordination.record_slot("client", first)
    assert coordination.read_state(path)["next_at"] >= reserved


def test_unreadable_access_cache_does_not_block_protection(home):
    root = home / "plugin-data/reddit"
    root.mkdir(parents=True, exist_ok=True)
    (root / "access-cache.json").write_text("{not json", encoding="utf-8")
    assert client.protect_credentials(True)["protected"] is True
    assert not (root / "access-cache.json").exists()


def test_one_damaged_field_keeps_the_readable_settings():
    client.save_config({"client_id": "abc", "client_secret": "shh"})
    payload = json.loads(client.config_path().read_text())
    payload["client_secret"]["$fernet"] = "invalid"
    client.config_path().write_text(json.dumps(payload))
    assert client.load_config().get("client_id") == "abc"


def test_unreadable_storage_key_rotates_so_credentials_can_be_saved(home):
    root = home / "plugin-data/reddit"
    root.mkdir(parents=True, exist_ok=True)
    (root / "storage-key.json").write_text(json.dumps({"dpapi": "bm90LWEta2V5"}), encoding="utf-8")
    client.save_config({"client_id": "id", "client_secret": "secret"})
    assert client.load_config()["client_secret"] == "secret"


def test_reading_never_replaces_the_storage_key(home):
    client.save_config({"client_id": "id", "client_secret": "secret"})
    key_path = home / "plugin-data/reddit/storage-key.json"
    key_path.write_text("{not json", encoding="utf-8")
    loaded = client.load_config()
    assert "client_secret" not in loaded
    # The read dropped the unreadable field and left the key alone: only a write
    # may rotate it, so a temporary failure cannot destroy the other credentials.
    assert key_path.read_text(encoding="utf-8") == "{not json"
    client.save_config({"client_id": "id", "client_secret": "replacement"})
    assert client.load_config()["client_secret"] == "replacement"


def test_authorization_values_are_redacted_whatever_they_look_like():
    assert redaction.safe("Authorization: Basic YWJjOmRlZg==") == "Authorization: Basic [redacted]"
    assert redaction.safe("Authorization: Digest abc123def456") == "Authorization: Digest [redacted]"
    assert redaction.safe("a post about basic tutorial writing") == "a post about basic tutorial writing"


def test_reservation_refuses_when_pacing_state_cannot_be_written(monkeypatch):
    def unwritable(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(coordination.os, "replace", unwritable)
    with pytest.raises(RuntimeError, match="not writable"):
        coordination.reserve_slot("client")


def test_corrupt_pacing_state_refuses_to_send(monkeypatch):
    path = coordination._slot_path("client")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("{bad json", encoding="utf-8")
    with pytest.raises(RuntimeError, match="unreadable"):
        coordination.reserve_slot("client")


def test_undecodable_key_file_is_replaced_by_a_write(home):
    root = home / "plugin-data/reddit"
    root.mkdir(parents=True, exist_ok=True)
    (root / "storage-key.json").write_bytes(bytes([0xFF, 0xFE]) + b" not utf8")
    client.save_config({"client_id": "id", "client_secret": "secret"})
    assert client.load_config()["client_secret"] == "secret"


def test_settings_only_save_does_not_need_the_key_store(monkeypatch):
    def no_cipher(*args, **kwargs):
        raise AssertionError("the key store must not be touched for a settings-only save")

    monkeypatch.setattr(client.secrets_store, "_cipher", no_cipher)
    client.save_config({"background_refresh": True})
    assert client.load_config()["background_refresh"] is True


def test_short_authorization_values_are_redacted():
    assert redaction.safe("Authorization: Basic YTpi") == "Authorization: Basic [redacted]"


def test_a_published_budget_is_not_written_twice(monkeypatch):
    budget = coordination.reserve_slot("client")
    budget.capture({"X-Ratelimit-Remaining": "0", "X-Ratelimit-Reset": "60"})
    writes = []
    real = coordination._write_state
    monkeypatch.setattr(coordination, "_write_state", lambda *a, **kw: (writes.append(1), real(*a, **kw))[1])
    coordination.record_slot("client", budget)
    coordination.record_slot("client", budget)
    assert len(writes) == 1


def test_a_failed_publish_stays_pending(monkeypatch):
    budget = coordination.reserve_slot("client")
    budget.capture({"X-Ratelimit-Remaining": "0"})
    monkeypatch.setattr(coordination, "_write_state", lambda *a, **kw: False)
    coordination.record_slot("client", budget)
    assert budget.unpublished is True


class NoNetworkSession:
    has_refresh_token = True

    def require_account(self):
        return "owner"

    def identity(self):
        return {"name": "owner"}

    def request(self, method, path, **kwargs):
        pytest.fail(f"dead endpoint was requested: {path}")

    def account_listing(self, view, limit=25, after=""):
        raise client.RedditError(f"Unknown account listing: {view}")

    def inbox(self, where="unread", limit=25, mark=False):
        pytest.fail(f"inbox requested {where}")


def test_account_schema_does_not_advertise_removed_saved_categories():
    schema = next(s for s in tools.SCHEMAS if s["name"] == "reddit_account")
    assert "saved_categories" not in schema["parameters"]["properties"]["view"]["enum"]


def test_account_rejects_removed_saved_categories_without_a_request(monkeypatch):
    monkeypatch.setattr(client, "session", lambda: NoNetworkSession())
    result = json.loads(tools.reddit_account({"view": "saved_categories"}))
    assert result["ok"] is False
    assert "Unknown account listing" in result["error"]


def test_inbox_schema_does_not_advertise_removed_modmail_routes():
    schema = next(s for s in tools.SCHEMAS if s["name"] == "reddit_inbox")
    description = schema["description"].lower()
    assert "modmail" not in description
    assert "modunread" not in description


def test_inbox_rejects_removed_modmail_routes_before_a_request(home, monkeypatch):
    session = client.Reddit(
        creds={"client_id": "x", "client_secret": "y", "user_agent": "test"},
        token={},
        home=home,
    )
    monkeypatch.setattr(
        session, "request", lambda *args, **kwargs: pytest.fail("dead route was requested")
    )
    monkeypatch.setattr(client, "session", lambda: session)
    for where in ("modmail", "modunread"):
        result = json.loads(tools.reddit_inbox({"where": where}))
        assert result["ok"] is False
        assert "not a /message/ route" in result["error"]

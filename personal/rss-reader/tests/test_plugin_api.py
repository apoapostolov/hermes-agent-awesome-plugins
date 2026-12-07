"""Tests for the RSS Reader fetch path (dashboard/plugin_api.py).

Runs ``_read_response`` against fake responses so no socket is opened. Both
editions are parametrised, because the two ``dashboard/plugin_api.py`` files are
byte-identical and one copy must not drift from the other.
Requires fastapi + pytest:
``python -m pytest personal/rss-reader/tests -q``
"""

from __future__ import annotations

import gzip
import importlib.util
import logging
import random
import socket
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError
# Test-only parse of XML this adapter generated; no untrusted XML is read here.
from xml.etree import ElementTree

import pytest

pytest.importorskip("fastapi")
from fastapi import HTTPException  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
EDITIONS = {
    "personal": REPO / "personal" / "rss-reader" / "dashboard" / "plugin_api.py",
    "public": REPO / "public" / "rss-reader" / "dashboard" / "plugin_api.py",
}
FEED = (
    b'<?xml version="1.0" encoding="utf-8"?>'
    b'<rss version="2.0"><channel><title>Hermes QA</title></channel></rss>'
)


class FakeHeaders:
    def __init__(self, encoding: str | None = None, charset: str | None = None) -> None:
        self.encoding = encoding
        self.charset = charset

    def get(self, name: str, default=None):
        if str(name).lower() == "content-encoding":
            return self.encoding if self.encoding is not None else default
        return default

    def get_content_charset(self, default=None):
        return self.charset or default


class FakeResponse:
    def __init__(self, payload: bytes, encoding: str | None = None) -> None:
        self.payload = payload
        self.offset = 0
        self.status = 200
        self.headers = FakeHeaders(encoding=encoding, charset=None)

    def read(self, size: int = -1) -> bytes:
        end = len(self.payload) if size is None or size < 0 else min(len(self.payload), self.offset + size)
        chunk = self.payload[self.offset:end]
        self.offset = end
        return chunk


@pytest.fixture(params=sorted(EDITIONS))
def plugin_api(request):
    path = EDITIONS[request.param]
    spec = importlib.util.spec_from_file_location(f"rss_reader_plugin_api_{request.param}", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_gzip_body_is_decompressed(plugin_api):
    """A Content-Encoding: gzip feed must arrive as the XML the server sent."""
    body = plugin_api._read_response(FakeResponse(gzip.compress(FEED), encoding="gzip"))
    assert body == FEED
    assert body.startswith(b"<?xml")
    assert "\ufffd" not in body.decode("utf-8")


def test_gzip_magic_bytes_are_decompressed_without_the_header(plugin_api):
    """Some servers compress while ignoring the identity request header."""
    body = plugin_api._read_response(FakeResponse(gzip.compress(FEED), encoding=None))
    assert body == FEED


def test_double_gzip_body_is_decompressed_twice(plugin_api):
    """A proxy may re-encode an already compressed body as `gzip, gzip`."""
    payload = gzip.compress(gzip.compress(FEED))
    body = plugin_api._read_response(FakeResponse(payload, encoding="gzip, gzip"))
    assert body == FEED


def test_one_declared_layer_still_undoes_every_layer_the_body_carries(plugin_api):
    """A header that names gzip once must not leave a second layer behind."""
    payload = gzip.compress(gzip.compress(FEED))
    body = plugin_api._read_response(FakeResponse(payload, encoding="gzip, identity"))
    assert body == FEED


def test_a_compressed_body_over_the_limit_with_a_small_feed_is_accepted(plugin_api):
    """The 2 MB limit applies to the feed, never to what came over the wire.

    Incompressible bytes make gzip grow the body, so this transfer is larger
    than the feed limit while the feed itself sits under it.
    """
    feed = random.Random(0).randbytes(plugin_api._MAX_BYTES - 10)
    payload = gzip.compress(feed)
    assert len(payload) > plugin_api._MAX_BYTES, "gzip must grow incompressible bytes here"
    assert len(feed) < plugin_api._MAX_BYTES
    assert plugin_api._read_response(FakeResponse(payload, encoding="gzip")) == feed


def test_the_wire_ceiling_still_bounds_the_read(plugin_api):
    oversized = b"x" * (plugin_api._MAX_COMPRESSED_BYTES + 1)
    with pytest.raises(ValueError, match="2 MB"):
        plugin_api._read_response(FakeResponse(oversized))


def test_stacked_layers_stop_at_the_layer_ceiling(plugin_api):
    payload = FEED
    for _ in range(plugin_api._MAX_LAYERS + 1):
        payload = gzip.compress(payload)
    with pytest.raises(ValueError, match="layers"):
        plugin_api._read_response(FakeResponse(payload, encoding="gzip"))


def test_identity_body_is_returned_untouched(plugin_api):
    body = plugin_api._read_response(FakeResponse(FEED, encoding="identity"))
    assert body == FEED


def test_size_limit_applies_to_the_decompressed_bytes(plugin_api):
    payload = gzip.compress(b"<rss>" + b"x" * (plugin_api._MAX_BYTES + 10) + b"</rss>")
    assert len(payload) < plugin_api._MAX_BYTES, "the bomb must arrive compressed"
    with pytest.raises(ValueError, match="2 MB"):
        plugin_api._read_response(FakeResponse(payload, encoding="gzip"))


def test_broken_gzip_body_fails_as_a_value_error(plugin_api):
    with pytest.raises(ValueError, match="gzip"):
        plugin_api._read_response(FakeResponse(b"this is not gzip", encoding="gzip"))


def test_truncated_gzip_body_fails_as_a_value_error(plugin_api):
    with pytest.raises(ValueError, match="gzip"):
        plugin_api._read_response(FakeResponse(gzip.compress(FEED)[:12], encoding="gzip"))


def _set_compat(monkeypatch, value=None):
    if value is None:
        monkeypatch.delenv("RSS_READER_FAKEIP_COMPAT", raising=False)
    else:
        monkeypatch.setenv("RSS_READER_FAKEIP_COMPAT", value)


def _patch_addresses(monkeypatch, plugin_api, *addresses):
    """Replace only this module's socket, so no test can open a real one."""
    fake_socket = SimpleNamespace(
        AF_INET=socket.AF_INET,
        SOCK_STREAM=socket.SOCK_STREAM,
        gaierror=socket.gaierror,
        getaddrinfo=lambda *args, **kwargs: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 0)) for address in addresses
        ],
    )
    monkeypatch.setattr(plugin_api, "socket", fake_socket)


def test_fakeip_compat_allows_the_reserved_range_when_enabled(plugin_api, monkeypatch):
    """The reported failure: fake-ip DNS made every feed refresh fail."""
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, "198.18.7.9")
    plugin_api._public_addresses("feeds.example.com")


def test_fakeip_compat_off_still_rejects_the_reserved_range(plugin_api, monkeypatch):
    _set_compat(monkeypatch)
    _patch_addresses(monkeypatch, plugin_api, "198.18.7.9")
    with pytest.raises(ValueError, match=r"Feed host must resolve to a public IPv4 address\."):
        plugin_api._public_addresses("feeds.example.com")


@pytest.mark.parametrize("value", ["0", "false", "no", "off", "maybe", ""])
def test_fakeip_compat_falsy_values_keep_the_check(plugin_api, monkeypatch, value):
    _set_compat(monkeypatch, value)
    _patch_addresses(monkeypatch, plugin_api, "198.18.7.9")
    with pytest.raises(ValueError, match="public IPv4"):
        plugin_api._public_addresses("feeds.example.com")


@pytest.mark.parametrize("value", ["1", "TRUE", "YeS", "On"])
def test_fakeip_compat_truthy_values_are_case_insensitive(plugin_api, monkeypatch, value):
    _set_compat(monkeypatch, value)
    _patch_addresses(monkeypatch, plugin_api, "198.18.7.9")
    plugin_api._public_addresses("feeds.example.com")


@pytest.mark.parametrize("address", ["169.254.169.254", "10.0.0.5", "127.0.0.1"])
def test_fakeip_compat_still_rejects_private_addresses(plugin_api, monkeypatch, address):
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, address)
    with pytest.raises(ValueError, match="public IPv4"):
        plugin_api._public_addresses("feeds.example.com")


def test_fakeip_compat_rejects_a_mixed_address_set(plugin_api, monkeypatch):
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, "198.18.7.9", "10.0.0.5")
    with pytest.raises(ValueError, match="public IPv4"):
        plugin_api._public_addresses("feeds.example.com")


def test_fakeip_compat_lets_a_public_address_pass(plugin_api, monkeypatch):
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, "93.184.216.34")
    plugin_api._public_addresses("feeds.example.com")


@pytest.mark.parametrize("address", ["198.18.5.5", "198.19.200.10"])
def test_fakeip_compat_rejects_a_literal_fake_ip_url(plugin_api, monkeypatch, address):
    """A literal 198.18 address must not get the hostname-only compat skip."""
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, address)
    with pytest.raises(HTTPException) as exc:
        plugin_api._download(
            f"http://{address}/feed.xml", {"Accept-Encoding": "identity"}
        )
    assert exc.value.status_code == 400
    assert "public IPv4" in str(exc.value.detail)


def test_literal_private_ip_url_is_blocked_with_compat_enabled(plugin_api, monkeypatch):
    """_validate_url allows the literal, so the address check must reject it."""
    _set_compat(monkeypatch, "on")
    _patch_addresses(monkeypatch, plugin_api, "169.254.169.254")
    with pytest.raises(HTTPException) as exc:
        plugin_api._download(
            "http://169.254.169.254/latest/meta-data/", {"Accept-Encoding": "identity"}
        )
    assert exc.value.status_code == 400
    assert "public IPv4" in str(exc.value.detail)


def test_fakeip_warning_is_logged_once_per_download(plugin_api, monkeypatch, caplog):
    """One warning per _download call, even across redirect hops."""
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, "198.18.9.9", "198.18.9.10")
    redirect = HTTPError(
        "https://feeds.example.com/feed.xml",
        302,
        "Found",
        {"Location": "https://cdn.example.com/feed.xml"},
        None,
    )

    class Opener:
        def __init__(self):
            self.requested: list[str] = []

        def open(self, request, timeout=None):
            self.requested.append(request.full_url)
            if len(self.requested) == 1:
                raise redirect
            return FakeResponse(FEED)

    opener = Opener()
    with patch.object(plugin_api, "build_opener", return_value=opener), caplog.at_level(logging.WARNING):
        result = plugin_api._download(
            "https://feeds.example.com/feed.xml", {"Accept-Encoding": "identity"}
        )
    assert result["status"] == 200
    assert opener.requested == [
        "https://feeds.example.com/feed.xml",
        "https://cdn.example.com/feed.xml",
    ]
    warnings = [row for row in caplog.records if "198.18" in row.getMessage()]
    assert len(warnings) == 1
    assert all(row.levelno == logging.WARNING for row in warnings)


class FakeRedditSession:
    """Records the grant used and replays mocked Reddit listing responses."""

    def __init__(self, responses, refresh=False):
        self.responses = list(responses)
        self.calls = []
        self._refresh = refresh

    @property
    def has_refresh_token(self):
        return self._refresh

    def request(self, method, path, params=None, app_only=False):
        self.calls.append(
            {
                "method": method,
                "path": path,
                "params": dict(params or {}),
                "app_only": app_only,
            }
        )
        if not self.responses:
            raise AssertionError("unexpected extra Reddit read")
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def _reddit_listing(count=25, start=0):
    children = []
    for index in range(start, start + count):
        children.append(
            {
                "kind": "t3",
                "data": {
                    "name": f"t3_post{index}",
                    "id": f"post{index}",
                    "title": f"Post {index} & more",
                    "author": f"user{index}",
                    "permalink": f"/r/demo/comments/post{index}/post_{index}/",
                    "created_utc": 1760000000 + index,
                    "selftext": "body <not html> & fine",
                    "link_flair_text": 'Flair "A"',
                    "url": "https://example.com/x",
                },
            }
        )
    return {"data": {"children": children}}


def _patch_reddit(monkeypatch, plugin_api, session, creds=None):
    """Stub the module loader so no real credential file is ever read."""
    values = {
        "client_id": "SENTINEL_CLIENT_ID",
        "client_secret": "SENTINEL_SECRET_NEVER_EXPORT",
        "user_agent": "rss-reader-test",
    }
    fake = SimpleNamespace(
        load_credentials=lambda: dict(values if creds is None else creds),
        Reddit=lambda creds: session,
        RedditError=RuntimeError,
    )
    monkeypatch.setattr(plugin_api, "_reddit_client_module", lambda: fake)
    plugin_api._REDDIT_CACHE.clear()
    return values


@pytest.mark.parametrize(
    "value, expected",
    [
        ("https://www.reddit.com/r/technology", "technology"),
        ("https://old.reddit.com/r/python/.rss", "python"),
        ("https://www.reddit.com/r/gaming/new/", "gaming"),
        ("r/LocalLLaMA", "LocalLLaMA"),
        ("/r/science", "science"),
        ("https://www.reddit.com/r/a", None),
        ("https://example.com/r/python", None),
    ],
)
def test_reddit_subreddit_grammar(plugin_api, value, expected):
    """Full URLs, the r/name shortcut and the old .rss form all resolve."""
    assert plugin_api._reddit_subreddit(value) == expected


def test_reddit_atom_conversion_preserves_fields_and_is_well_formed(plugin_api):
    """The generated feed keeps the fields parseFeed reads and 25 entries max."""
    xml = plugin_api._reddit_listing_to_atom("demo", _reddit_listing(26))
    root = ElementTree.fromstring(xml)
    ns = {"a": "http://www.w3.org/2005/Atom"}
    entries = root.findall("a:entry", ns)
    assert len(entries) == 25
    first = entries[0]
    assert first.findtext("a:title", namespaces=ns) == "Post 0 & more"
    assert first.findtext("a:id", namespaces=ns) == "t3_post0"
    assert first.find("a:link", ns).get("href").startswith("https://www.reddit.com/r/demo/comments/post0/")
    assert first.findtext("a:author/a:name", namespaces=ns) == "user0"
    assert first.find("a:category", ns).get("label") == 'Flair "A"'
    assert first.findtext("a:content", namespaces=ns) == "body <not html> & fine"
    assert first.findtext("a:published", namespaces=ns).endswith("Z")


def test_reddit_fetch_uses_app_only_when_logged_out(plugin_api, monkeypatch):
    session = FakeRedditSession([_reddit_listing(2)])
    _patch_reddit(monkeypatch, plugin_api, session)
    result = plugin_api.fetch_reddit(
        plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
    )
    assert result["status"] == 200
    assert "<entry>" in result["text"]
    assert result["url"] == "https://oauth.reddit.com/r/demo/new"
    assert session.calls == [
        {
            "method": "GET",
            "path": "/r/demo/new",
            "params": {"limit": 25},
            "app_only": True,
        }
    ]


def test_reddit_fetch_prefers_account_when_logged_in(plugin_api, monkeypatch):
    session = FakeRedditSession([_reddit_listing(2)], refresh=True)
    _patch_reddit(monkeypatch, plugin_api, session)
    result = plugin_api._fetch_reddit(
        plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
    )
    assert result["status"] == 200
    assert [call["app_only"] for call in session.calls] == [False]


@pytest.mark.parametrize(
    "error, rate",
    [
        ("app token failed (400): invalid_client", False),
        ("token refresh failed (400): invalid_grant", False),
        ("Reddit API GET /r/demo/new -> 429: too many requests", True),
    ],
)
def test_reddit_fetch_falls_back_to_app_only_on_auth_or_rate(
    plugin_api, monkeypatch, error, rate
):
    """Account auth and rate refusals hand the read to the app-only grant."""
    responses = [RuntimeError(error)] * 3 if rate else [RuntimeError(error)]
    session = FakeRedditSession(responses + [_reddit_listing(1)], refresh=True)
    _patch_reddit(monkeypatch, plugin_api, session)
    with patch.object(plugin_api.time, "sleep") as sleep:
        result = plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert result["status"] == 200
    assert [call["app_only"] for call in session.calls] == [False] * len(session.calls[:-1]) + [True]
    assert [call.args[0] for call in sleep.call_args_list] == ([1, 2] if rate else [])


@pytest.mark.parametrize(
    "error, expected",
    [
        ("404 from Reddit: this subreddit is private", "private, banned or removed"),
        ("403 from Reddit: insufficient scope", "refused this read"),
        ("Reddit returned a broken body", "could not provide this feed"),
    ],
)
def test_reddit_fetch_does_not_fall_back_on_hard_failures(
    plugin_api, monkeypatch, error, expected
):
    """A clearly unavailable feed is reported, never retried on another grant."""
    session = FakeRedditSession([RuntimeError(error)], refresh=True)
    _patch_reddit(monkeypatch, plugin_api, session)
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert expected in exc.value.detail
    assert [call["app_only"] for call in session.calls] == [False]


def test_reddit_fetch_reports_missing_app(plugin_api, monkeypatch):
    session = FakeRedditSession([])
    _patch_reddit(
        monkeypatch,
        plugin_api,
        session,
        creds={"client_id": "", "client_secret": "", "user_agent": "test"},
    )
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert exc.value.status_code == 502
    assert "No Reddit app" in exc.value.detail


def test_reddit_fetch_reports_expired_sign_in(plugin_api, monkeypatch):
    session = FakeRedditSession(
        [
            RuntimeError("token refresh failed (400): invalid_grant"),
            RuntimeError("401 from Reddit: unauthorized"),
        ],
        refresh=True,
    )
    _patch_reddit(monkeypatch, plugin_api, session)
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert "sign-in expired" in exc.value.detail


def test_reddit_fetch_reports_private_subreddit(plugin_api, monkeypatch):
    session = FakeRedditSession([RuntimeError("403 from Reddit: this subreddit is private")])
    _patch_reddit(monkeypatch, plugin_api, session)
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/private")
        )
    assert "private, banned or removed" in exc.value.detail


def test_reddit_fetch_reports_rate_limit(plugin_api, monkeypatch):
    session = FakeRedditSession(
        [RuntimeError("Reddit API GET /r/demo/new -> 429: too many requests")] * 3
    )
    _patch_reddit(monkeypatch, plugin_api, session)
    with patch.object(plugin_api.time, "sleep") as sleep, pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert "rate-limited" in exc.value.detail
    assert [call.args[0] for call in sleep.call_args_list] == [1, 2]


def test_reddit_rate_limit_retries_only_within_a_bounded_backoff(plugin_api, monkeypatch):
    """A shared-budget refusal backs off twice, then a later 429 stops."""
    session = FakeRedditSession(
        [
            RuntimeError("Shared Reddit rate budget exhausted; retry after 3 seconds"),
            RuntimeError("Shared Reddit rate budget exhausted; retry after 3 seconds"),
            _reddit_listing(1),
        ]
    )
    _patch_reddit(monkeypatch, plugin_api, session)
    with patch.object(plugin_api.time, "sleep") as sleep:
        result = plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert result["status"] == 200
    assert len(session.calls) == 3
    assert [call.args[0] for call in sleep.call_args_list] == [1, 2]
    assert max(call.args[0] for call in sleep.call_args_list) <= 5


def test_reddit_fetch_never_leaks_credentials(plugin_api, monkeypatch, caplog):
    """Neither a success, a failure nor a log line carries app keys or tokens."""
    session = FakeRedditSession([_reddit_listing(1)], refresh=True)
    values = _patch_reddit(monkeypatch, plugin_api, session)
    with caplog.at_level(logging.DEBUG):
        result = plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert all(secret not in repr(result) for secret in values.values())
    assert all(secret not in row.getMessage() for row in caplog.records)

    failure = FakeRedditSession(
        [RuntimeError("403 from Reddit: insufficient scope")], refresh=True
    )
    _patch_reddit(monkeypatch, plugin_api, failure)
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert all(secret not in exc.value.detail for secret in values.values())


def test_reddit_cache_caps_reads_across_refreshes(plugin_api, monkeypatch):
    session = FakeRedditSession([_reddit_listing(1)])
    _patch_reddit(monkeypatch, plugin_api, session)
    payload = plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
    first = plugin_api._fetch_reddit(payload)
    second = plugin_api._fetch_reddit(payload)
    assert first["text"] == second["text"]
    assert len(session.calls) == 1


def test_reddit_credentials_never_reach_results_or_logs(plugin_api, monkeypatch, caplog):
    session = FakeRedditSession([_reddit_listing(1)])
    creds = _patch_reddit(monkeypatch, plugin_api, session)
    with caplog.at_level(logging.DEBUG):
        result = plugin_api.fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert creds["client_id"] not in repr(result) + caplog.text
    assert creds["client_secret"] not in repr(result) + caplog.text

    failing = FakeRedditSession([RuntimeError("403 from Reddit: private")])
    _patch_reddit(monkeypatch, plugin_api, failing, creds=creds)
    with caplog.at_level(logging.DEBUG), pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert creds["client_secret"] not in str(exc.value.detail) + caplog.text


def test_reddit_adapter_source_does_not_handle_credentials_itself():
    """Token minting and secret reads stay in the Reddit plugin, both editions."""
    for path in EDITIONS.values():
        source = path.read_text(encoding="utf-8")
        assert "REDDIT_CLIENT_SECRET" not in source
        assert "REDDIT_REFRESH_TOKEN" not in source
        assert "grant_type" not in source
        assert "https://www.reddit.com/r/{subreddit}/.rss" not in source


# --- Services tab: Reddit OAuth status and actions -------------------------


def _service_client(monkeypatch, plugin_api, creds, token):
    fake = SimpleNamespace(
        load_credentials=lambda: dict(creds),
        load_token=lambda: dict(token),
    )
    monkeypatch.setattr(plugin_api, "_reddit_client_module", lambda: fake)
    return fake


def test_reddit_service_status_has_no_secret_fields_or_values(plugin_api, monkeypatch):
    creds = {
        "client_id": "SENTINEL_CLIENT_ID",
        "client_secret": "SENTINEL_SECRET_NEVER_EXPORT",
        "user_agent": "rss-reader-test",
    }
    token = {"refresh_token": "SENTINEL_REFRESH_TOKEN", "username": "apo"}
    _service_client(monkeypatch, plugin_api, creds, token)
    result = plugin_api.reddit_service_status()
    assert result["badge"] == "Account connected"
    assert result["configured"] is True
    assert result["public_reads"] is True
    assert result["logged_in"] is True
    assert result["username"] == "apo"
    forbidden = {
        "client_id", "client_secret", "refresh_token", "access_token",
        "config_file", "token_file", "config", "state", "code",
    }
    assert forbidden.isdisjoint(result)
    text = repr(result)
    for sentinel in ("SENTINEL_CLIENT_ID", "SENTINEL_SECRET_NEVER_EXPORT", "SENTINEL_REFRESH_TOKEN"):
        assert sentinel not in text


@pytest.mark.parametrize(
    "configured, logged_in, expected",
    [
        (True, False, "App-only ready"),
        (True, True, "Account connected"),
        (False, False, "Not configured"),
    ],
)
def test_reddit_service_badge_follows_configured_and_login(
    plugin_api, monkeypatch, configured, logged_in, expected
):
    _service_client(
        monkeypatch,
        plugin_api,
        {"client_id": "id" if configured else "", "client_secret": "s" if configured else ""},
        {"refresh_token": "t" if logged_in else "", "username": ""},
    )
    result = plugin_api.reddit_service_status()
    assert result["badge"] == expected
    assert result["public_reads"] is configured


def test_reddit_service_status_is_unavailable_when_plugin_cannot_load(plugin_api, monkeypatch):
    def broken():
        raise plugin_api._RedditFeedError("missing", "plugin")

    monkeypatch.setattr(plugin_api, "_reddit_client_module", broken)
    result = plugin_api.reddit_service_status()
    assert result["badge"] == "Unavailable"
    assert result["configured"] is False
    assert result["logged_in"] is False


def test_reddit_service_check_returns_only_a_mapped_state(plugin_api, monkeypatch):
    monkeypatch.setattr(plugin_api, "_reddit_oauth_listing", lambda sub: {"data": {"children": []}})
    assert plugin_api.reddit_service_check() == {
        "state": "success",
        "message": plugin_api._REDDIT_SERVICE_MESSAGES["success"],
    }
    for exc, expected in (
        (plugin_api._RedditFeedError("SENTINEL rate detail", "rate"), "rate"),
        (plugin_api._RedditFeedError("SENTINEL private detail", "private"), "failure"),
        (RuntimeError("SENTINEL raw exception"), "failure"),
    ):
        def boom(sub, exc=exc):
            raise exc

        monkeypatch.setattr(plugin_api, "_reddit_oauth_listing", boom)
        result = plugin_api.reddit_service_check()
        assert result["state"] == expected
        assert "SENTINEL" not in repr(result)


def test_reddit_service_login_routes_reuse_the_plugin_flow(plugin_api, monkeypatch):
    calls = []

    class FakeLogin:
        def start(self):
            calls.append("start")
            return {
                "status": "awaiting_approval",
                "authorize_url": "https://www.reddit.com/api/v1/authorize?client_id=SENTINEL_CLIENT_ID&state=abc",
                "expires_in_seconds": 900,
                "state": "SENTINEL_STATE",
                "redirect_uri": "SENTINEL_REDIRECT",
                "listening_on": "SENTINEL_LISTENER",
            }

        def result(self):
            calls.append("status")
            return {
                "status": "logged_in", "logged_in": True, "username": "apo",
                "redirect_uri": "SENTINEL_REDIRECT", "token_file": "SENTINEL_PATH",
            }

        def logout(self):
            calls.append("logout")
            return {"status": "logged_out", "token_removed": True}

    monkeypatch.setattr(plugin_api, "_reddit_login_module", lambda: FakeLogin())
    started = plugin_api.reddit_service_login_start()
    assert started["status"] == "awaiting_approval"
    assert started["authorize_url"].startswith("https://www.reddit.com/")
    assert "SENTINEL_STATE" not in repr(started)
    assert "SENTINEL_REDIRECT" not in repr(started)
    status = plugin_api.reddit_service_login_status()
    assert status == {"status": "logged_in", "logged_in": True, "username": "apo"}
    assert plugin_api.reddit_service_logout() == {
        "status": "logged_out",
        "message": plugin_api._REDDIT_SERVICE_MESSAGES["logged_out"],
    }
    assert calls == ["start", "status", "logout"]


def test_reddit_service_route_source_has_no_credential_handling(plugin_api):
    """Secret minting and raw config reads stay in the Reddit plugin."""
    source = Path(plugin_api.__file__).read_text(encoding="utf-8")
    block = source[source.index("def _reddit_service_badge"):]
    for forbidden in ("grant_type", "client_secret =", "refresh_token =", "token_file"):
        assert forbidden not in block
    assert "March 2027" in plugin_api._REDDIT_SERVICE_API_NOTE
    assert "OAuth reads still work" in plugin_api._REDDIT_SERVICE_API_NOTE

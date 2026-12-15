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


def _load_edition(name: str):
    path = EDITIONS[name]
    spec = importlib.util.spec_from_file_location(f"rss_reader_plugin_api_single_{name}", path)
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


class FakeProviderResponse:
    """Minimal ProviderResponse shape returned by credentialed_provider_request."""

    def __init__(self, status, payload=None):
        self.status = status
        self._payload = payload
        self.headers = {}
        self.body = b""

    def json(self):
        if isinstance(self._payload, Exception):
            raise self._payload
        return self._payload


def _patch_provider(monkeypatch, plugin_api, *responses):
    """Stub the declared-sign-in request seam; every call is recorded, no network."""
    calls = []
    queue = list(responses)

    def request(method, path, params=None):
        calls.append({"method": method, "path": path, "params": dict(params or {})})
        if not queue:
            raise AssertionError("unexpected extra Reddit read")
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item

    monkeypatch.setattr(plugin_api, "_reddit_provider_request", request)
    plugin_api._REDDIT_CACHE.clear()
    return calls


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


def test_reddit_fetch_reads_through_the_declared_oauth_path(plugin_api, monkeypatch):
    calls = _patch_provider(monkeypatch, plugin_api, FakeProviderResponse(200, _reddit_listing(2)))
    result = plugin_api.fetch_reddit(
        plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
    )
    assert result["status"] == 200
    assert "<entry>" in result["text"]
    assert result["url"] == "https://oauth.reddit.com/r/demo/new"
    assert calls == [{"method": "GET", "path": "/r/demo/new", "params": {"limit": 25}}]


@pytest.mark.parametrize(
    "status, expected",
    [
        (403, "refused this read"),
        (404, "private, banned or removed"),
        (500, "could not provide this feed"),
    ],
)
def test_reddit_fetch_maps_provider_status_without_leaking(plugin_api, monkeypatch, status, expected):
    _patch_provider(monkeypatch, plugin_api, FakeProviderResponse(status, {"error": "SENTINEL"}))
    with pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert exc.value.status_code == 502
    assert expected in exc.value.detail
    assert "SENTINEL" not in exc.value.detail


def test_reddit_rate_limit_retries_only_within_a_bounded_backoff(plugin_api, monkeypatch):
    """A 429 backs off twice, then succeeds within the bound."""
    calls = _patch_provider(
        monkeypatch,
        plugin_api,
        FakeProviderResponse(429),
        FakeProviderResponse(429),
        FakeProviderResponse(200, _reddit_listing(1)),
    )
    with patch.object(plugin_api.time, "sleep") as sleep:
        result = plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert result["status"] == 200
    assert len(calls) == 3
    assert [call.args[0] for call in sleep.call_args_list] == [1, 2]
    assert max(call.args[0] for call in sleep.call_args_list) <= 5


def test_reddit_rate_limit_stops_after_the_retry_budget(plugin_api, monkeypatch):
    _patch_provider(monkeypatch, plugin_api, *[FakeProviderResponse(429)] * 3)
    if hasattr(plugin_api, "_reddit_app_only_listing"):
        def fallback(subreddit):
            raise plugin_api._RedditFeedError(plugin_api._REDDIT_DETAILS["rate"], "rate")

        monkeypatch.setattr(plugin_api, "_reddit_app_only_listing", fallback)
    with patch.object(plugin_api.time, "sleep") as sleep, pytest.raises(HTTPException) as exc:
        plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
        )
    assert "rate-limited" in exc.value.detail
    assert [call.args[0] for call in sleep.call_args_list] == [1, 2]


def test_reddit_cache_caps_reads_across_refreshes(plugin_api, monkeypatch):
    calls = _patch_provider(monkeypatch, plugin_api, FakeProviderResponse(200, _reddit_listing(1)))
    payload = plugin_api.FeedRequest(url="https://www.reddit.com/r/demo")
    first = plugin_api._fetch_reddit(payload)
    second = plugin_api._fetch_reddit(payload)
    assert first["text"] == second["text"]
    assert len(calls) == 1


def test_reddit_provider_request_uses_rss_reader_declared_signin(plugin_api, monkeypatch):
    """The request goes through credentialed_provider_request with provider 'reddit'."""
    import sys
    import types

    calls = []
    signed_in = type("ProviderNotSignedIn", (RuntimeError,), {})
    auth_error = type("AuthError", (RuntimeError,), {"code": "oauth_client_id_missing"})

    def fake_request(provider, method, url, **kwargs):
        calls.append((provider, method, url, kwargs))
        return FakeProviderResponse(200, {})

    provider_module = types.ModuleType("hermes_cli.plugin_provider_requests")
    provider_module.ProviderNotSignedIn = signed_in
    provider_module.credentialed_provider_request = fake_request
    auth_module = types.ModuleType("hermes_cli.auth_constants")
    auth_module.AuthError = auth_error
    host = types.ModuleType("hermes_cli")
    host.plugin_provider_requests = provider_module
    host.auth_constants = auth_module
    with patch.dict(
        sys.modules,
        {
            "hermes_cli": host,
            "hermes_cli.plugin_provider_requests": provider_module,
            "hermes_cli.auth_constants": auth_module,
        },
    ):
        response = plugin_api._reddit_provider_request("GET", "/r/demo/new", {"limit": 25})
        assert response.status == 200
        assert calls[0][0] == "reddit"
        assert calls[0][1] == "GET"
        assert calls[0][2] == "https://oauth.reddit.com/r/demo/new?limit=25"

        def not_signed_in(provider, method, url, **kwargs):
            raise signed_in("Not signed in to reddit for plugin 'rss-reader'")

        provider_module.credentialed_provider_request = not_signed_in
        with pytest.raises(plugin_api._RedditFeedError) as exc:
            plugin_api._reddit_provider_request("GET", "/r/demo/new")
        assert "hermes auth add rss-reader:reddit" in exc.value.detail
        assert exc.value.kind == "signin"

        def missing_client(provider, method, url, **kwargs):
            raise auth_error("RSS_READER_REDDIT_CLIENT_ID is not set")

        provider_module.credentialed_provider_request = missing_client
        with pytest.raises(plugin_api._RedditFeedError) as exc:
            plugin_api._reddit_provider_request("GET", "/r/demo/new")
        assert "RSS_READER_REDDIT_CLIENT_ID" in exc.value.detail
        assert exc.value.kind == "config"


def test_reddit_reading_keeps_import_path_unchanged_and_public_sdk_only():
    """Neither edition mutates sys.path; public carries no Reddit plugin reach-in."""
    for name, path in EDITIONS.items():
        source = path.read_text(encoding="utf-8")
        assert "sys.path" not in source, path
        assert "grant_type" not in source, path
        if name == "public":
            for forbidden in (
                "reddit.client",
                "reddit.login",
                "load_credentials",
                "load_token",
                "_reddit_app_only_listing",
                "_reddit_client_module",
            ):
                assert forbidden not in source, (path, forbidden)
        else:
            assert "def _reddit_app_only_listing(" in source
            assert "def _reddit_client_module(" in source
        manifest = (path.parents[1] / "plugin.yaml").read_text(encoding="utf-8")
        assert "id: reddit" in manifest
        assert "authorize_url: https://www.reddit.com/api/v1/authorize" in manifest
        assert "client_id_env: RSS_READER_REDDIT_CLIENT_ID" in manifest
        assert "client_secret_env: RSS_READER_REDDIT_CLIENT_SECRET" in manifest
        assert "- oauth.reddit.com" in manifest
        assert "RSS_READER_REDDIT_CLIENT_SECRET" in manifest


class _FakeRedditSession:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def request(self, method, path, params=None, app_only=False):
        self.calls.append({
            "method": method, "path": path,
            "params": dict(params or {}), "app_only": app_only,
        })
        item = self.responses.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def _patch_app_only(monkeypatch, api, responses, creds=None):
    values = creds if creds is not None else {
        "client_id": "REDDIT_APP_ID",
        "client_secret": "REDDIT_APP_SECRET",
        "user_agent": "rss-reader-test",
    }
    session = _FakeRedditSession(responses)
    fake = SimpleNamespace(
        load_credentials=lambda: dict(values),
        Reddit=lambda creds: session,
    )
    monkeypatch.setattr(api, "_reddit_client_module", lambda: fake)
    api._REDDIT_CACHE.clear()
    return session


def test_personal_unsigned_reddit_feed_falls_back_to_app_only_read(monkeypatch):
    """Personal edition keeps public-subreddit reads when only the Reddit app is set."""
    api = _load_edition("personal")

    def unsigned(method, path, params=None):
        raise api._RedditFeedError(api._REDDIT_DETAILS["signin"], "signin")

    monkeypatch.setattr(api, "_reddit_provider_request", unsigned)
    session = _patch_app_only(monkeypatch, api, [_reddit_listing(2)])
    result = api.fetch_reddit(api.FeedRequest(url="https://www.reddit.com/r/demo"))
    assert result["status"] == 200
    assert "<entry>" in result["text"]
    assert session.calls == [{
        "method": "GET", "path": "/r/demo/new",
        "params": {"limit": 25}, "app_only": True,
    }]


def test_personal_signed_in_reddit_feed_uses_own_signin_without_app_only(monkeypatch):
    api = _load_edition("personal")
    calls = []

    def signed_in(method, path, params=None):
        calls.append((method, path, dict(params or {})))
        return FakeProviderResponse(200, _reddit_listing(1))

    monkeypatch.setattr(api, "_reddit_provider_request", signed_in)

    def forbidden_fallback(subreddit):
        raise AssertionError("app-only fallback must not run while own sign-in succeeds")

    monkeypatch.setattr(api, "_reddit_app_only_listing", forbidden_fallback)
    result = api.fetch_reddit(api.FeedRequest(url="https://www.reddit.com/r/demo"))
    assert result["status"] == 200
    assert calls == [("GET", "/r/demo/new", {"limit": 25})]


def test_personal_expired_own_signin_falls_back_to_app_only_read(monkeypatch):
    api = _load_edition("personal")
    monkeypatch.setattr(api, "_reddit_provider_request", lambda *a, **k: FakeProviderResponse(401))
    session = _patch_app_only(monkeypatch, api, [_reddit_listing(1)])
    result = api.fetch_reddit(api.FeedRequest(url="https://www.reddit.com/r/demo"))
    assert result["status"] == 200
    assert [call["app_only"] for call in session.calls] == [True]


def test_personal_app_only_reports_missing_reddit_plugin(monkeypatch):
    api = _load_edition("personal")

    def unsigned(method, path, params=None):
        raise api._RedditFeedError(api._REDDIT_DETAILS["signin"], "signin")

    def missing():
        raise api._RedditFeedError(api._REDDIT_DETAILS["plugin"], "plugin")

    monkeypatch.setattr(api, "_reddit_provider_request", unsigned)
    monkeypatch.setattr(api, "_reddit_client_module", missing)
    with pytest.raises(HTTPException) as exc:
        api._fetch_reddit(api.FeedRequest(url="https://www.reddit.com/r/demo"))
    assert exc.value.status_code == 502
    assert "Reddit plugin installed" in exc.value.detail


def test_public_edition_provider_401_reports_expired_signin(monkeypatch):
    api = _load_edition("public")
    monkeypatch.setattr(api, "_reddit_provider_request", lambda *a, **k: FakeProviderResponse(401))
    with pytest.raises(HTTPException) as exc:
        api._fetch_reddit(api.FeedRequest(url="https://www.reddit.com/r/demo"))
    assert "sign-in for RSS Reader expired" in exc.value.detail


# --- Services tab: Reddit OAuth status and actions -------------------------


def test_reddit_service_status_has_no_secret_fields_or_values(plugin_api, monkeypatch):
    _patch_provider(monkeypatch, plugin_api, FakeProviderResponse(200, {"name": "apo"}))
    result = plugin_api.reddit_service_status()
    assert result["badge"] == "Account connected"
    assert result["configured"] is True
    assert result["logged_in"] is True
    assert result["username"] == "apo"
    forbidden = {
        "client_id", "client_secret", "refresh_token", "access_token",
        "config_file", "token_file", "config", "state", "code",
    }
    assert forbidden.isdisjoint(result)
    assert "SENTINEL" not in repr(result)


@pytest.mark.parametrize(
    "kind, logged_in, expected",
    [
        ("signin", False, "Not signed in"),
        ("config", False, "Not configured"),
        ("sdk", False, "Unavailable"),
        ("", True, "Account connected"),
    ],
)
def test_reddit_service_badge_follows_declared_signin(
    plugin_api, monkeypatch, kind, logged_in, expected
):
    if kind:
        _patch_provider(
            monkeypatch,
            plugin_api,
            plugin_api._RedditFeedError(plugin_api._REDDIT_DETAILS.get(kind, "x"), kind),
        )
    else:
        _patch_provider(monkeypatch, plugin_api, FakeProviderResponse(200, {"name": ""}))
    result = plugin_api.reddit_service_status()
    assert result["logged_in"] is logged_in
    assert result["badge"] == expected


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


def test_reddit_service_has_no_plugin_login_routes(plugin_api):
    """Sign-in belongs to Hermes; the plugin exposes no login or logout routes."""
    for name in (
        "reddit_service_login_start",
        "reddit_service_login_status",
        "reddit_service_logout",
    ):
        assert not hasattr(plugin_api, name), name
    assert "March 2027" in plugin_api._REDDIT_SERVICE_API_NOTE
    assert "OAuth reads still work" in plugin_api._REDDIT_SERVICE_API_NOTE

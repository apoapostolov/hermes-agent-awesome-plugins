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


def test_fakeip_warning_is_logged_once_across_reddit_429_retries(plugin_api, monkeypatch, caplog):
    """One warning per refresh, even when Reddit rate-limits a retry."""
    _set_compat(monkeypatch, "1")
    _patch_addresses(monkeypatch, plugin_api, "198.18.5.5")

    class Opener:
        def __init__(self):
            self.calls = 0

        def open(self, request, timeout=None):
            self.calls += 1
            if self.calls < 3:
                raise HTTPError(
                    "https://www.reddit.com/r/python/.rss",
                    429,
                    "Too Many Requests",
                    {},
                    None,
                )
            return FakeResponse(FEED)

    opener = Opener()
    with patch.object(plugin_api, "build_opener", return_value=opener), patch.object(
        plugin_api.time, "sleep"
    ) as sleep, caplog.at_level(logging.WARNING):
        result = plugin_api._fetch_reddit(
            plugin_api.FeedRequest(url="https://www.reddit.com/r/python/")
        )
    assert result["status"] == 200
    assert opener.calls == 3
    assert sleep.call_count == 2
    warnings = [row for row in caplog.records if "198.18" in row.getMessage()]
    assert len(warnings) == 1
    assert all(row.levelno == logging.WARNING for row in warnings)

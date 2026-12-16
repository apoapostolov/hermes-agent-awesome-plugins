"""RSS Reader backend API: fetch public feeds without shell execution."""
from __future__ import annotations

import gzip
import importlib.util
import io
import ipaddress
import json
import logging
import os
import re
import socket
import sys
import threading
import types
import time
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urljoin, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener
from xml.sax.saxutils import escape, quoteattr

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter()

_MAX_BYTES = 2_000_000
# The 2 MB limit applies to the decoded feed, so the read that happens before
# decoding gets its own, larger ceiling to bound the transfer instead.
_MAX_COMPRESSED_BYTES = 8_000_000
# Each layer costs one more decompression, so a stacked body stops at a count no
# real proxy produces.
_MAX_LAYERS = 4
_TIMEOUT = 25
_USER_AGENT = "HermesRSS/0.2"
_ARTICLE_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
)
_FAKEIP_ENV = "RSS_READER_FAKEIP_COMPAT"
_FAKEIP_NETWORK = ipaddress.ip_network("198.18.0.0/15")
logger = logging.getLogger(__name__)

# Reddit's public RSS ended in 2026. These reads are a short-lived bridge over
# the Reddit plugin's OAuth client; delete this block and the /reddit routes
# when public Data API access ends in March 2027.
_REDDIT_FEED_LIMIT = 25
_REDDIT_CACHE_SECONDS = 90
_REDDIT_CACHE_MAX = 32
_REDDIT_CACHE: dict[str, tuple[float, dict[str, str | int]]] = {}
_REDDIT_CACHE_LOCK = threading.Lock()


class FeedRequest(BaseModel):
    url: str
    user_agent: str | None = None
    cookie: str | None = None


class GradingSkillRequest(BaseModel):
    name: str
    content: str = ""
    create_if_missing: bool = False


class PreferenceFileRequest(BaseModel):
    filename: str
    content: str


class ToolsEnabledRequest(BaseModel):
    enabled: bool = False


class CommandResultRequest(BaseModel):
    id: str
    ok: bool = True
    result: object | None = None
    error: str = ""


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _validate_url(raw: str) -> str:
    parsed = urlparse(raw)
    if parsed.scheme not in {"http", "https"} or parsed.username or parsed.password:
        raise ValueError("Use a public HTTP(S) feed URL without credentials.")
    if parsed.port and parsed.port not in {80, 443}:
        raise ValueError("Feed URLs must use a standard HTTP or HTTPS port.")
    if not parsed.hostname or "." not in parsed.hostname:
        raise ValueError("Feed host must be public.")
    if parsed.hostname.lower().endswith((".local", ".internal")) or parsed.hostname.lower() in {"localhost", "local"}:
        raise ValueError("Private feed hosts are blocked.")
    return parsed.geturl()


def _fakeip_compat_enabled() -> bool:
    """Opt-in compatibility with DNS that maps every host into 198.18.0.0/15."""
    return os.environ.get(_FAKEIP_ENV, "").lower() in {"1", "true", "yes", "on"}


def _public_addresses(hostname: str, warned: list[bool] | None = None) -> None:
    try:
        infos = socket.getaddrinfo(hostname, None, socket.AF_INET, socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError("Feed host could not be resolved.") from exc
    addresses = {info[4][0] for info in infos}
    if not addresses or any(not ipaddress.ip_address(addr).is_global for addr in addresses):
        try:
            ipaddress.ip_address(hostname)
        except ValueError:
            is_literal = False
        else:
            is_literal = True
        if (
            not is_literal
            and _fakeip_compat_enabled()
            and addresses
            and all(ipaddress.ip_address(addr) in _FAKEIP_NETWORK for addr in addresses)
        ):
            if warned is not None and not warned:
                warned.append(True)
                logger.warning(
                    "RSS feed host resolved only to 198.18.0.0/15 fake-ip addresses. "
                    "The public IPv4 check is relaxed for this refresh."
                )
            return
        raise ValueError("Feed host must resolve to a public IPv4 address.")


def _unzip(body: bytes) -> bytes:
    # Read a bounded amount of output so a compression bomb cannot balloon past
    # the feed limit, and turn broken gzip into the 400 that _download reports.
    with gzip.GzipFile(fileobj=io.BytesIO(body)) as stream:
        try:
            return stream.read(_MAX_BYTES + 1)
        except (OSError, EOFError, zlib.error) as exc:
            raise ValueError("The feed declared gzip but the body is not valid gzip.") from exc


def _declares_gzip(response) -> bool:
    """True when the response names gzip among its content encodings."""
    header = str(response.headers.get("Content-Encoding") or "")
    return any(token.strip().lower() == "gzip" for token in header.split(","))


def _read_response(response) -> bytes:
    body = response.read(_MAX_COMPRESSED_BYTES + 1)
    if len(body) > _MAX_COMPRESSED_BYTES:
        raise ValueError("Feed exceeds 2 MB.")
    # urllib does not negotiate compression itself: a gzip feed arrives as bytes
    # that decode to mojibake rather than XML, so undo every layer the body
    # carries. A header that names gzip over a body that is not gzip still has
    # to be tried, and _unzip reports that as the 400 _download answers with.
    declared = _declares_gzip(response)
    layers = 0
    while layers < _MAX_LAYERS and ((layers == 0 and declared) or body[:2] == b"\x1f\x8b"):
        body = _unzip(body)
        layers += 1
    if body[:2] == b"\x1f\x8b":
        raise ValueError("The feed uses more compression layers than this plugin undoes.")
    if len(body) > _MAX_BYTES:
        raise ValueError("Feed exceeds 2 MB.")
    return body


def _hermes_home() -> Path:
    """Resolve the active profile's Hermes home; env is only a fallback.

    The host knows which profile this process serves, so ``get_hermes_home()``
    outranks ``HERMES_HOME`` when one process serves several profiles. The env
    path stays for hosts where core cannot be imported.
    """
    try:
        from hermes_constants import get_hermes_home

        return Path(get_hermes_home())
    except Exception:
        configured = os.environ.get("HERMES_HOME")
        if configured:
            return Path(configured)
        local_app_data = os.environ.get("LOCALAPPDATA")
        if local_app_data:
            return Path(local_app_data) / "hermes"
        return Path.home() / ".hermes"


def _skill_path(name: str) -> Path:
    if not name or not re.fullmatch(r"[a-z0-9][a-z0-9._-]{0,63}", name):
        raise HTTPException(status_code=400, detail="Invalid skill name.")
    return _hermes_home() / "skills" / name / "SKILL.md"


@router.get("/grading-skill")
def read_grading_skill(name: str) -> dict[str, str]:
    path = _skill_path(name.lower())
    return {"content": path.read_text(encoding="utf-8") if path.exists() else ""}


@router.post("/grading-skill")
def write_grading_skill(payload: GradingSkillRequest) -> dict[str, str]:
    path = _skill_path(payload.name.lower())
    if path.exists():
        return {"status": "present"}
    if not payload.create_if_missing:
        raise HTTPException(status_code=404, detail="Skill not found.")
    if len(payload.content.encode("utf-8")) > 100_000:
        raise HTTPException(status_code=413, detail="Skill is too large.")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(payload.content, encoding="utf-8")
    return {"status": "created"}


@router.post("/preference-file")
def write_preference_file(payload: PreferenceFileRequest) -> dict[str, str]:
    if payload.filename not in {"saved.json", "preference-report.md"}:
        raise HTTPException(status_code=400, detail="Invalid preference filename.")
    if len(payload.content.encode("utf-8")) > 2_000_000:
        raise HTTPException(status_code=413, detail="Preference file is too large.")
    path = _hermes_home() / "rss-reader" / payload.filename
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(payload.content, encoding="utf-8")
    return {"path": str(path)}


@router.post("/tools-enabled")
def write_tools_enabled(payload: ToolsEnabledRequest) -> dict[str, bool]:
    path = _hermes_home() / "rss-reader" / "tools-enabled.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"enabled": bool(payload.enabled)}), encoding="utf-8")
    return {"enabled": bool(payload.enabled)}


@router.get("/tools-enabled")
def read_tools_enabled() -> dict[str, bool]:
    path = _hermes_home() / "rss-reader" / "tools-enabled.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, TypeError):
        return {"enabled": False}
    return {"enabled": bool(isinstance(data, dict) and data.get("enabled") is True)}


@router.post("/command-result")
def write_command_result(payload: CommandResultRequest) -> dict[str, str]:
    ident = re.sub(r"[^a-zA-Z0-9_-]", "", payload.id)[:80]
    if not ident:
        raise HTTPException(status_code=400, detail="Invalid command id.")
    folder = _hermes_home() / "rss-reader" / "results"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{ident}.json"
    path.write_text(
        json.dumps(
            {"id": ident, "ok": bool(payload.ok), "result": payload.result, "error": str(payload.error or "")[:400]},
            ensure_ascii=True,
        ),
        encoding="utf-8",
    )
    return {"path": str(path)}


def _request_user_agent(payload: FeedRequest, fallback: str) -> str:
    raw = str(payload.user_agent or "").strip()
    if 1 <= len(raw) <= 512 and all(32 <= ord(ch) <= 126 for ch in raw):
        return raw
    return fallback


def _is_youtube_url(raw: str) -> bool:
    host = (urlparse(raw).hostname or "").lower()
    return host.endswith("youtube.com") or host.endswith("youtu.be") or host.endswith("youtube-nocookie.com")


def _cookie_header(raw: str) -> str:
    value = str(raw or "").strip()
    if not value:
        return ""
    if re.match(r"^[A-Za-z]:[\\/]", value) or value.startswith("/"):
        return ""
    if value.lower().startswith("cookie:"):
        value = value[7:].strip()
    if "\t" in value or value.lstrip().startswith("# Netscape"):
        pairs: list[str] = []
        for line in value.splitlines():
            if not line or line.startswith("#"):
                continue
            parts = line.split("\t")
            if len(parts) < 7:
                continue
            domain = parts[0].lower()
            if "youtube.com" not in domain and "google.com" not in domain:
                continue
            name, cookie_value = parts[5], parts[6]
            if name and "=" not in name:
                pairs.append(f"{name}={cookie_value}")
        return "; ".join(pairs)[:32000]
    if "=" not in value:
        return ""
    return value.replace("\n", " ").strip()[:32000]


def _headers_with_cookie(headers: dict[str, str], payload: FeedRequest, url: str) -> dict[str, str]:
    if not _is_youtube_url(url):
        return headers
    cookie = _cookie_header(payload.cookie or "")
    if not cookie:
        return headers
    return {**headers, "Cookie": cookie}


_REDDIT_SUBREDDIT_PATH = r"/?r/([A-Za-z0-9_]{2,50})(?:/(?:(?:hot|new|top|rising)(?:/\.rss)?|\.rss))?/?"
_XML_ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def _reddit_subreddit(raw: str) -> str | None:
    """Resolve a community URL, a bare r/name, or the old .rss form."""
    value = str(raw or "").strip()
    if not value:
        return None
    if "://" not in value:
        match = re.fullmatch(_REDDIT_SUBREDDIT_PATH, value, flags=re.I)
        return match.group(1) if match else None
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or parsed.username or parsed.password:
        return None
    if (parsed.hostname or "").lower() not in {"reddit.com", "www.reddit.com", "old.reddit.com", "new.reddit.com"}:
        return None
    path = (parsed.path or "/").rstrip("/") or "/"
    match = re.fullmatch(_REDDIT_SUBREDDIT_PATH, path, flags=re.I)
    return match.group(1) if match else None


def _reddit_api_url(raw: str) -> str | None:
    subreddit = _reddit_subreddit(raw)
    # Detection only: the .rss endpoint this used to name no longer exists.
    return f"https://www.reddit.com/r/{subreddit}/" if subreddit else None


class _RedditFeedError(Exception):
    """A mapped failure whose text carries no credential material."""

    def __init__(self, detail: str, kind: str = "failed") -> None:
        super().__init__(detail)
        self.detail = detail
        self.kind = kind


_REDDIT_DETAILS = {
    "plugin": "Reddit feeds need the Reddit plugin installed. Install it and run `hermes reddit setup`.",
    "app": "No Reddit app is configured. Create a web app at https://www.reddit.com/prefs/apps and run `hermes reddit setup`.",
    "sdk": "Reddit feeds need a Hermes with plugin OAuth sign-in support (0.22.3 or newer).",
    "config": "Set RSS_READER_REDDIT_CLIENT_ID and RSS_READER_REDDIT_CLIENT_SECRET in this profile's .env, then run `hermes auth add rss-reader:reddit`.",
    "signin": "Reddit feeds need your Reddit sign-in for RSS Reader. Run `hermes auth add rss-reader:reddit`.",
    "expired": "The Reddit sign-in for RSS Reader expired or was revoked. Run `hermes auth add rss-reader:reddit` again.",
    "private": "That subreddit is private, banned or removed, so it has no public feed.",
    "forbidden": "Reddit refused this read. Sign in again with `hermes auth add rss-reader:reddit` so the app grant has the read scope.",
    "rate": "Reddit rate-limited this feed. Wait a few seconds, then refresh again.",
    "failed": "Reddit could not provide this feed. No articles were fetched.",
}


def _reddit_error_kind(exc: Exception) -> str:
    text = str(exc).lower()
    if "app token failed" in text or "no reddit app" in text or "client id" in text:
        return "app"
    if "rate" in text or "429" in text or "retry after" in text or "budget exhausted" in text:
        return "rate"
    if "refresh" in text or "invalid_grant" in text or "revoked" in text or "401" in text:
        return "expired"
    if "404" in text or "banned" in text or "private" in text or "removed" in text:
        return "private"
    if "403" in text or "scope" in text:
        return "forbidden"
    return "failed"


def _reddit_provider_request(method: str, path: str, params: dict[str, object] | None = None):
    """One Reddit API call through RSS Reader's own declared OAuth sign-in.

    Hermes attaches the bearer and refreshes the grant; this plugin never reads,
    stores or refreshes a Reddit credential.
    """
    try:
        from hermes_cli.auth_constants import AuthError
        from hermes_cli.plugin_provider_requests import (
            ProviderNotSignedIn,
            credentialed_provider_request,
        )
    except ImportError as exc:
        raise _RedditFeedError(_REDDIT_DETAILS["sdk"], "sdk") from exc
    url = "https://oauth.reddit.com" + path
    if params:
        url += "?" + urlencode(params)
    try:
        return credentialed_provider_request("reddit", method, url, timeout=20.0)
    except ProviderNotSignedIn as exc:
        raise _RedditFeedError(_REDDIT_DETAILS["signin"], "signin") from exc
    except AuthError as exc:
        code = str(getattr(exc, "code", "") or "")
        if code in {"oauth_client_id_missing", "oauth_client_secret_missing"}:
            raise _RedditFeedError(_REDDIT_DETAILS["config"], "config") from exc
        raise _RedditFeedError(_REDDIT_DETAILS["expired"], "expired") from exc
    except Exception as exc:  # noqa: BLE001 - provider failures are mapped without their text
        kind = _reddit_error_kind(exc)
        raise _RedditFeedError(_REDDIT_DETAILS.get(kind, _REDDIT_DETAILS["failed"]), kind) from exc


def _reddit_client_module():
    """Load the Reddit plugin's client without changing the process import path."""
    plugins = _hermes_home() / "plugins"
    client_path = plugins / "reddit" / "client.py"
    if not client_path.is_file():
        raise _RedditFeedError(_REDDIT_DETAILS["plugin"], "plugin")
    package_name = "_rss_reader_reddit_host"
    if package_name not in sys.modules:
        package = types.ModuleType(package_name)
        package.__path__ = [str(plugins / "reddit")]
        sys.modules[package_name] = package
    module_name = f"{package_name}.client"
    cached = sys.modules.get(module_name)
    if cached is not None:
        return cached
    try:
        spec = importlib.util.spec_from_file_location(module_name, client_path)
        if spec is None or spec.loader is None:
            raise ImportError("Reddit client module spec is missing")
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
    except (ImportError, OSError, RuntimeError) as exc:
        sys.modules.pop(module_name, None)
        raise _RedditFeedError(_REDDIT_DETAILS["plugin"], "plugin") from exc
    return module


def _reddit_app_only_listing(subreddit: str) -> dict:
    """Public-subreddit read through the Reddit plugin's app-only token."""
    module = _reddit_client_module()
    creds = module.load_credentials()
    if not creds.get("client_id") or not creds.get("client_secret"):
        raise _RedditFeedError(_REDDIT_DETAILS["app"], "app")
    session = module.Reddit(creds=creds)
    path = f"/r/{subreddit}/new"
    params = {"limit": _REDDIT_FEED_LIMIT}
    for attempt in range(3):
        try:
            return session.request("GET", path, params=params, app_only=True)
        except Exception as exc:  # noqa: BLE001 - Reddit failures are mapped
            kind = _reddit_error_kind(exc)
            if kind == "rate" and attempt < 2:
                time.sleep(min(2 ** attempt, 5))
                continue
            raise _RedditFeedError(_REDDIT_DETAILS.get(kind, _REDDIT_DETAILS["failed"]), kind) from exc
    raise _RedditFeedError(_REDDIT_DETAILS["rate"], "rate")  # pragma: no cover


def _xml_value(value: object, limit: int) -> str:
    text = _XML_ILLEGAL.sub("", str(value if value is not None else ""))[:limit]
    return escape(text)


def _xml_attr(value: object, limit: int) -> str:
    text = _XML_ILLEGAL.sub("", str(value if value is not None else ""))[:limit]
    return quoteattr(text)


def _reddit_timestamp(value: object) -> str:
    try:
        moment = datetime.fromtimestamp(float(value), tz=timezone.utc)
    except (TypeError, ValueError, OSError, OverflowError):
        moment = datetime.fromtimestamp(0, tz=timezone.utc)
    return moment.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _reddit_permalink(data: dict, subreddit: str) -> str:
    raw = str(data.get("permalink") or "").strip()
    if raw.startswith("/") and not raw.startswith("//"):
        return "https://www.reddit.com" + raw
    ident = str(data.get("id") or "").strip()
    if ident:
        return f"https://www.reddit.com/r/{quote(subreddit)}/comments/{quote(ident)}/"
    return f"https://www.reddit.com/r/{quote(subreddit)}/"


def _reddit_listing_to_atom(subreddit: str, listing: dict) -> str:
    """Turn a Reddit listing into the Atom shape parseFeed already reads."""
    children: list = []
    if isinstance(listing, dict):
        data = listing.get("data")
        if isinstance(data, dict):
            children = data.get("children") or []
    entries: list[str] = []
    latest = ""
    for child in children:
        if len(entries) >= _REDDIT_FEED_LIMIT:
            break
        if not isinstance(child, dict) or child.get("kind") != "t3":
            continue
        item = child.get("data")
        if not isinstance(item, dict):
            continue
        ident = _xml_value(item.get("name") or "t3_" + str(item.get("id") or ""), 128)
        title = _xml_value(item.get("title") or "Untitled", 300)
        permalink = _reddit_permalink(item, subreddit)
        author = _xml_value(item.get("author") or "[deleted]", 64)
        when = _reddit_timestamp(item.get("created_utc"))
        latest = max(latest, when)
        flair = _xml_value(item.get("link_flair_text") or "", 120)
        selftext = str(item.get("selftext") or "").strip()
        body = selftext or "Link: " + str(item.get("url") or permalink)
        category = f"<category term={_xml_attr(flair, 120)} label={_xml_attr(flair, 120)}/>" if flair else ""
        entries.append(
            "<entry>"
            f"<title>{title}</title>"
            f"<id>{ident}</id>"
            f'<link rel="alternate" href={_xml_attr(permalink, 1024)}/>'
            f"<published>{when}</published>"
            f"<updated>{when}</updated>"
            f"<author><name>{author}</name></author>"
            f"{category}"
            f'<content type="text">{_xml_value(body, 8000)}</content>'
            "</entry>"
        )
    feed_id = f"https://www.reddit.com/r/{subreddit}/"
    return (
        '<?xml version="1.0" encoding="utf-8"?>'
        '<feed xmlns="http://www.w3.org/2005/Atom">'
        f"<title>{_xml_value('r/' + subreddit, 120)}</title>"
        f"<id>{_xml_value(feed_id, 256)}</id>"
        f"<updated>{latest or _reddit_timestamp(0)}</updated>"
        + "".join(entries)
        + "</feed>"
    )


def _reddit_provider_listing(subreddit: str) -> dict:
    """One subreddit read through RSS Reader's own declared Reddit sign-in."""
    path = f"/r/{subreddit}/new"
    params = {"limit": _REDDIT_FEED_LIMIT}
    # A 429 or a rate refusal backs off twice and stays bounded.
    for attempt in range(3):
        try:
            response = _reddit_provider_request("GET", path, params)
        except _RedditFeedError as exc:
            if exc.kind == "rate" and attempt < 2:
                time.sleep(min(2 ** attempt, 5))
                continue
            raise
        status = int(getattr(response, "status", 0) or 0)
        if status == 429 and attempt < 2:
            time.sleep(min(2 ** attempt, 5))
            continue
        if status == 200:
            try:
                return response.json()
            except ValueError as exc:
                raise _RedditFeedError(_REDDIT_DETAILS["failed"], "failed") from exc
        if status == 401:
            raise _RedditFeedError(_REDDIT_DETAILS["expired"], "expired")
        if status == 403:
            raise _RedditFeedError(_REDDIT_DETAILS["forbidden"], "forbidden")
        if status == 404:
            raise _RedditFeedError(_REDDIT_DETAILS["private"], "private")
        if status == 429:
            raise _RedditFeedError(_REDDIT_DETAILS["rate"], "rate")
        raise _RedditFeedError(_REDDIT_DETAILS["failed"], "failed")
    raise _RedditFeedError(_REDDIT_DETAILS["rate"], "rate")  # pragma: no cover


def _reddit_oauth_listing(subreddit: str) -> dict:
    """Own declared sign-in first, then the Reddit plugin's app-only fallback."""
    try:
        return _reddit_provider_listing(subreddit)
    except _RedditFeedError as exc:
        if exc.kind not in {"sdk", "config", "signin", "expired", "rate"}:
            raise
        return _reddit_app_only_listing(subreddit)


def _fetch_reddit(payload: FeedRequest) -> dict[str, str | int]:
    subreddit = _reddit_subreddit(payload.url)
    if not subreddit:
        raise ValueError("Use a Reddit community URL such as https://www.reddit.com/r/python.")
    key = subreddit.lower()
    now = time.monotonic()
    with _REDDIT_CACHE_LOCK:
        cached = _REDDIT_CACHE.get(key)
        if cached and now - cached[0] < _REDDIT_CACHE_SECONDS:
            return dict(cached[1])
    try:
        listing = _reddit_oauth_listing(subreddit)
        text = _reddit_listing_to_atom(subreddit, listing)
    except _RedditFeedError as exc:
        raise HTTPException(status_code=502, detail=exc.detail) from exc
    result: dict[str, str | int] = {
        "text": text,
        "url": f"https://oauth.reddit.com/r/{subreddit}/new",
        "status": 200,
    }
    with _REDDIT_CACHE_LOCK:
        if len(_REDDIT_CACHE) >= _REDDIT_CACHE_MAX:
            oldest = min(_REDDIT_CACHE, key=lambda name: _REDDIT_CACHE[name][0])
            _REDDIT_CACHE.pop(oldest, None)
        _REDDIT_CACHE[key] = (now, result)
    return dict(result)


@router.post("/reddit")
def fetch_reddit(payload: FeedRequest) -> dict[str, str | int]:
    try:
        return _fetch_reddit(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise HTTPException(status_code=502, detail=f"Reddit download failed: {exc}") from exc
# Reddit service status for the Services settings tab. Every value here is a
# boolean or a display name; Hermes owns the token and the plugin never sees it.
_REDDIT_SERVICE_API_NOTE = (
    "Public RSS is retired, OAuth reads still work. This is a bridge until "
    "Data API access ends in March 2027."
)
_REDDIT_SERVICE_MESSAGES = {
    "success": "Reddit read succeeded.",
    "failure": "Reddit read failed.",
    "rate": "Reddit rate-limited this read. Wait a few seconds and try again.",
    "unavailable": "Reddit sign-in is not available in this Hermes.",
}


def _reddit_service_badge(status: dict) -> str:
    if not status.get("plugin"):
        return "Unavailable"
    if status.get("logged_in"):
        return "Account connected"
    if not status.get("configured"):
        return "Not configured"
    return "Not signed in"


def _reddit_account_probe() -> tuple[bool, str | None, str]:
    """Read the profile name through the declared sign-in; returns (logged_in, username, kind)."""
    try:
        response = _reddit_provider_request("GET", "/api/v1/me")
    except _RedditFeedError as exc:
        return False, None, exc.kind
    except Exception:  # noqa: BLE001 - status never carries exception text
        return False, None, "failed"
    if int(getattr(response, "status", 0) or 0) != 200:
        return False, None, "expired"
    try:
        payload = response.json()
    except ValueError:
        payload = {}
    username = None
    if isinstance(payload, dict):
        username = str(payload.get("name") or "")[:64] or None
    return True, username, ""


def _reddit_service_snapshot() -> dict:
    """Booleans, a display name and a fixed note. Never emits config contents."""
    unavailable = {
        "plugin": False,
        "configured": False,
        "public_reads": False,
        "logged_in": False,
        "username": None,
        "badge": "Unavailable",
        "api_note": _REDDIT_SERVICE_API_NOTE,
    }
    logged_in, username, kind = _reddit_account_probe()
    if kind == "sdk":
        return dict(unavailable)
    snapshot = {
        "plugin": True,
        "configured": kind != "config",
        "public_reads": False,
        "logged_in": logged_in,
        "username": username,
        "api_note": _REDDIT_SERVICE_API_NOTE,
    }
    snapshot["badge"] = _reddit_service_badge(snapshot)
    return snapshot


@router.get("/reddit-service/status")
def reddit_service_status() -> dict:
    return _reddit_service_snapshot()


@router.post("/reddit-service/check")
def reddit_service_check() -> dict:
    """One public-subreddit read; only a success/failure/rate state comes back."""
    try:
        _reddit_oauth_listing("technology")
        state = "success"
    except _RedditFeedError as exc:
        state = "rate" if exc.kind == "rate" else "failure"
    except Exception:  # noqa: BLE001 - the response never carries exception text
        state = "failure"
    return {"state": state, "message": _REDDIT_SERVICE_MESSAGES[state]}


@router.post("/article")
def fetch_article(payload: FeedRequest) -> dict[str, str | int]:
    if _reddit_api_url(payload.url):
        return fetch_reddit(payload)
    return _download(
        payload.url,
        _headers_with_cookie(
            {
                "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
                "Accept-Encoding": "identity",
                "User-Agent": _request_user_agent(payload, _ARTICLE_UA),
            },
            payload,
            payload.url,
        ),
    )


_FEEDSEARCH = "https://feedsearch.dev/api/v1/search"
_DISCOVERY_TLDS = (
    "com", "org", "net", "io", "co", "ai", "dev", "app", "me", "tv",
    "info", "biz", "news", "online", "xyz", "site", "tech", "store",
    "us", "ca", "uk", "au", "nz", "de", "fr", "es", "it", "nl",
    "be", "se", "no", "dk", "fi", "pl", "cz", "at", "ch", "ie",
    "pt", "in", "jp", "kr", "sg", "za", "br", "mx", "bg"
)


def _discover_targets(raw: str) -> tuple[str, list[str]]:
    value = str(raw or "").strip()
    if not value:
        raise ValueError("Give a website URL, domain, or site name to search.")
    if "://" in value or "." in value or "/" in value:
        query = _discover_query(value)
        return query, [query]
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,62}", value, re.IGNORECASE):
        raise ValueError("Use a site name, domain, or public website URL.")
    return value, [f"https://{value}.{tld}" for tld in _DISCOVERY_TLDS]


def _feedsearch_lookup(query: str) -> list[dict[str, object]]:
    target = f"{_FEEDSEARCH}?url={quote(query, safe='')}&info=true"
    opener = build_opener(_NoRedirect())
    request = Request(
        target,
        headers={
            "Accept": "application/json",
            "Accept-Encoding": "identity",
            "User-Agent": _USER_AGENT,
        },
    )
    with opener.open(request, timeout=min(_TIMEOUT, 12)) as response:
        body = _read_response(response)
    data = json.loads(body.decode("utf-8"))
    if not isinstance(data, list):
        raise ValueError("Feedsearch returned an unexpected payload.")
    return [row for row in data if isinstance(row, dict)]


def _discover_query(raw: str) -> str:
    value = str(raw or "").strip()
    if not value:
        raise ValueError("Give a website URL or domain to search.")
    if "://" not in value:
        value = "https://" + value
    return _validate_url(value)


@router.post("/discover")
def discover_feeds(payload: FeedRequest) -> dict[str, object]:
    try:
        query, targets = _discover_targets(payload.url)
        rows: list[dict[str, object]] = []
        failures = 0
        with ThreadPoolExecutor(max_workers=8) as pool:
            futures = {pool.submit(_feedsearch_lookup, target): target for target in targets}
            for future in as_completed(futures):
                try:
                    rows.extend(future.result())
                except (HTTPError, URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError):
                    failures += 1
        if not rows and failures == len(targets):
            raise ValueError("Feed discovery returned no usable results.")
        return {"feeds": rows[:300], "query": query, "targets": len(targets)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise HTTPException(status_code=502, detail=f"Feedsearch failed: {exc}") from exc


@router.post("/feed")
def fetch_feed(payload: FeedRequest) -> dict[str, str | int]:
    if _reddit_api_url(payload.url):
        return fetch_reddit(payload)
    return _download(
        payload.url,
        _headers_with_cookie(
            {"Accept-Encoding": "identity", "User-Agent": _request_user_agent(payload, _USER_AGENT)},
            payload,
            payload.url,
        ),
    )


def _download(source_url: str, headers: dict[str, str], warned: list[bool] | None = None) -> dict[str, str | int]:
    try:
        url = _validate_url(source_url)
        opener = build_opener(_NoRedirect())
        if warned is None:
            warned = []
        for _ in range(4):
            parsed = urlparse(url)
            _public_addresses(parsed.hostname or "", warned)
            host = (parsed.hostname or "").lower()
            if "Cookie" in headers and "youtube.com" not in host and "youtu.be" not in host and "google.com" not in host:
                headers = {key: value for key, value in headers.items() if key.lower() != "cookie"}
            request = Request(url, headers=headers)
            try:
                response = opener.open(request, timeout=_TIMEOUT)
            except HTTPError as exc:
                if exc.code in {301, 302, 303, 307, 308}:
                    location = exc.headers.get("Location")
                    if not location:
                        raise ValueError(f"The feed returned HTTP {exc.code} without a redirect target.")
                    url = _validate_url(urljoin(url, location))
                    continue
                raise ValueError(f"The feed returned HTTP {exc.code}.") from exc
            body = _read_response(response)
            charset = response.headers.get_content_charset() or "utf-8"
            try:
                text = body.decode(charset)
            except (LookupError, UnicodeDecodeError):
                text = body.decode("utf-8", errors="replace")
            return {"text": text, "url": url, "status": response.status}
        raise ValueError("The feed redirects too many times.")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (HTTPError, URLError, TimeoutError, OSError) as exc:
        raise HTTPException(status_code=502, detail=f"Feed download failed: {exc}") from exc


class PreviewRequest(BaseModel):
    url: str
    label: str = ""


@router.post("/preview")
def open_in_preview(payload: PreviewRequest) -> dict[str, str]:
    """Open an article in the desktop RSS browser pane.

    Emits a ``plugin.rss-reader.preview`` event; the desktop half renders the
    page in a SandboxedFrame workspace pane.
    """
    try:
        url = _validate_url(payload.url)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    label = (payload.label or url).strip()
    try:
        from hermes_cli.plugin_events import broadcast_plugin_event
    except ImportError as exc:
        raise HTTPException(status_code=503, detail=f"Preview unavailable: {exc}") from exc
    broadcast_plugin_event("rss-reader", "preview", {"url": url, "label": label})
    return {"opened": url}

"""Tests for the Catalog Redesign Python half (dashboard/plugin_api.py).

Both editions are parametrised so one copy cannot drift from the other on the
shared routes. Every test runs against a temporary HERMES_HOME and never
touches the real profile tree.
"""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
from fastapi import HTTPException  # noqa: E402

REPO = Path(__file__).resolve().parents[3]
EDITIONS = {
    "public": REPO / "public" / "catalog-redesign" / "dashboard" / "plugin_api.py",
    "personal": REPO / "personal" / "catalog-redesign" / "dashboard" / "plugin_api.py",
}


def load_edition(edition: str):
    path = EDITIONS[edition]
    name = f"catalog_redesign_api_{edition}_{abs(hash(str(path)))}"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


@pytest.fixture(params=["public", "personal"])
def api(request):
    return request.param, load_edition(request.param)


@pytest.fixture
def isolated_home(tmp_path, monkeypatch):
    home = tmp_path / "hermes"
    home.mkdir()
    monkeypatch.setenv("HERMES_HOME", str(home))
    return home


@pytest.fixture
def profile_home(tmp_path, monkeypatch):
    home = tmp_path / "hermes" / "profiles" / "alpha"
    home.mkdir(parents=True)
    monkeypatch.setenv("HERMES_HOME", str(home))
    return home


def write_skill(home: Path, name: str, body: str = "body") -> Path:
    folder = home / "skills" / name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "SKILL.md").write_text(
        f"---\nname: {name}\ndescription: demo skill\ncategory: demo\nversion: 1.2.3\n---\n{body}\n",
        encoding="utf-8",
    )
    return folder


def expect_http(error: pytest.ExceptionInfo, status: int) -> None:
    assert error.value.status_code == status


# --------------------------------------------------------------- review item 1


def test_local_artwork_scan_returns_the_plugins_own_image(api, isolated_home):
    _edition, module = api
    plugin = isolated_home / "plugins" / "demo"
    (plugin / "docs").mkdir(parents=True)
    (plugin / "plugin.yaml").write_text('name: "demo"\nversion: "1.0.0"\n', encoding="utf-8")
    (plugin / "docs" / "hero.png").write_bytes(b"\x89PNG\r\n\x1a\nfakepng")

    result = module.plugin_icons(refresh=1, profile="default")

    assert "error" not in result
    assert result["profile"] == "default"
    row = next(row for row in result["rows"] if row["name"] == "demo")
    assert row["data"].startswith("data:image/png;base64,")


def test_artwork_scan_skips_oversized_images(api, isolated_home):
    _edition, module = api
    plugin = isolated_home / "plugins" / "huge"
    plugin.mkdir(parents=True)
    (plugin / "plugin.yaml").write_text('name: "huge"\nversion: "1.0.0"\n', encoding="utf-8")
    (plugin / "icon.png").write_bytes(b"x" * 300_001)

    result = module.plugin_icons(refresh=1, profile="default")

    assert result["rows"] == []


# --------------------------------------------------------------- review item 2


def test_bound_profile_follows_the_hermes_home_layout(api, tmp_path, monkeypatch):
    _edition, module = api
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "solo"))
    assert module.bound_profile() == "default"

    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes" / "profiles" / "work"))
    assert module.bound_profile() == "work"


def test_profile_bound_routes_decline_a_foreign_profile(api, profile_home):
    _edition, module = api
    live = write_skill(profile_home, "keep")
    archived_source = profile_home / "skills" / ".archive" / "old"
    archived_source.mkdir(parents=True)
    (archived_source / "SKILL.md").write_text("---\nname: old\n---\n", encoding="utf-8")

    with pytest.raises(HTTPException) as error:
        module.plugin_icons(refresh=1, profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.health(profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.catalog_plugins(profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.skills_archive(profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.skills_archive_add(module.ArchiveRequest(name="keep"), profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.skills_archive_restore(module.RestoreRequest(folder="old"), profile="beta")
    expect_http(error, 409)

    with pytest.raises(HTTPException) as error:
        module.update_all_status(profile="beta")
    expect_http(error, 409)

    # A declined request never moved the profile's files.
    assert live.is_dir()
    assert archived_source.is_dir()

    accepted = module.skills_archive(profile="alpha")
    assert accepted["profile"] == "alpha"


def test_archive_restore_round_trip_moves_only_that_profile(api, profile_home):
    _edition, module = api
    live = write_skill(profile_home, "curator-demo")

    added = module.skills_archive_add(module.ArchiveRequest(name="curator-demo"), profile="alpha")
    assert added["ok"] is True
    assert added["profile"] == "alpha"
    assert not live.exists()
    archived = profile_home / "skills" / ".archive" / "curator-demo"
    assert archived.is_dir()
    assert (archived / "SKILL.md").is_file()

    listing = module.skills_archive(profile="alpha")
    assert listing["total"] == 1
    assert listing["rows"][0]["folder"] == "curator-demo"
    assert listing["rows"][0]["name"] == "curator-demo"

    restored = module.skills_archive_restore(module.RestoreRequest(folder="curator-demo"), profile="alpha")
    assert restored["ok"] is True
    assert restored["name"] == "curator-demo"
    assert live.is_dir()
    assert not archived.exists()


def test_archive_add_suffixes_a_name_clash(api, profile_home):
    _edition, module = api
    write_skill(profile_home, "dupe")
    module.skills_archive_add(module.ArchiveRequest(name="dupe"), profile="alpha")
    write_skill(profile_home, "dupe")

    second = module.skills_archive_add(module.ArchiveRequest(name="dupe"), profile="alpha")

    assert second["folder"] != "dupe"
    assert second["folder"].startswith("dupe-")
    assert (profile_home / "skills" / ".archive" / "dupe").is_dir()
    assert (profile_home / "skills" / ".archive" / second["folder"]).is_dir()


def test_archive_routes_refuse_bad_names_and_clashing_restores(api, profile_home):
    _edition, module = api

    with pytest.raises(HTTPException) as error:
        module.skills_archive_add(module.ArchiveRequest(name="../victim"), profile="alpha")
    expect_http(error, 400)

    with pytest.raises(HTTPException) as error:
        module.skills_archive_add(module.ArchiveRequest(name="missing"), profile="alpha")
    expect_http(error, 404)

    with pytest.raises(HTTPException) as error:
        module.skills_archive_restore(module.RestoreRequest(folder="missing"), profile="alpha")
    expect_http(error, 404)

    plan = profile_home / "skills" / "plain"
    plan.mkdir(parents=True)
    with pytest.raises(HTTPException) as error:
        module.skills_archive_add(module.ArchiveRequest(name="plain"), profile="alpha")
    expect_http(error, 409)

    write_skill(profile_home, "busy")
    module.skills_archive_add(module.ArchiveRequest(name="busy"), profile="alpha")
    write_skill(profile_home, "busy")
    with pytest.raises(HTTPException) as error:
        module.skills_archive_restore(module.RestoreRequest(folder="busy"), profile="alpha")
    expect_http(error, 409)


def test_snapshot_cache_is_keyed_by_hermes_home(api, tmp_path, monkeypatch):
    _edition, module = api
    home_a = tmp_path / "a"
    home_b = tmp_path / "b"
    home_a.mkdir()
    home_b.mkdir()
    calls: list[str] = []

    def fake_download(kind: str):
        calls.append(os.environ.get("HERMES_HOME", ""))
        return [{"key": kind, "name": kind, "s": kind}]

    monkeypatch.setattr(module, "_download", fake_download)

    monkeypatch.setenv("HERMES_HOME", str(home_a))
    rows_a, _meta = module.snapshot("plugins", force=True)
    assert len(calls) == 1

    monkeypatch.setenv("HERMES_HOME", str(home_b))
    rows_b, _meta = module.snapshot("plugins", force=True)
    assert len(calls) == 2
    assert rows_a is not rows_b
    assert rows_b == [{"key": "plugins", "name": "plugins", "s": "plugins"}]

    monkeypatch.setenv("HERMES_HOME", str(home_a))
    again, _meta = module.snapshot("plugins")
    assert len(calls) == 2
    assert again == rows_a

    health = module.health(profile="default")
    assert health["catalogs"]["plugins"]["rows"] == 1


def test_update_targets_accept_only_plain_plugin_names(api):
    _edition, module = api
    targets = module._update_targets(
        ["--force", "demo", "demo", " ok-name ", "a b", "", "sub/dir", None, "-x"]
    )
    assert targets == ["demo", "ok-name"]


def test_update_all_refuses_to_start_with_no_plain_name(api, isolated_home):
    _edition, module = api
    result = module.update_all(module.UpdateAllRequest(plugins=["--force", " "]), profile="default")
    assert result == {"status": "nothing", "progress": []}


# ------------------------------------------------------------------ edition cut


def test_connector_toggle_route_only_exists_in_personal(api):
    edition, module = api
    paths = {getattr(route, "path", "") for route in module.router.routes}
    assert "/icons" in paths
    assert "/skills/archive/add" in paths
    if edition == "public":
        assert "/servers/toggle" not in paths
    else:
        assert "/servers/toggle" in paths

"""Sidebar Manager backend — read session provenance from the local state DB.

The desktop half uses this to decide which sessions belong to channel or cron
filters on a device. It never writes state and never reads another plugin's
settings.
"""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter

from hermes_cli.config import get_hermes_home

router = APIRouter()


@router.get("/session-sources")
def session_sources():
    db = get_hermes_home() / "state.db"
    if not db.exists():
        return {"sources": {}}
    uri = db.as_uri() + "?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    try:
        rows = con.execute("SELECT id, source FROM sessions").fetchall()
    finally:
        con.close()
    return {"sources": {str(row[0]): str(row[1]) for row in rows if row[1]}}

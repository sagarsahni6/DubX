"""SQLite-backed job and cache storage for DubX v2."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime
from typing import Any

from config import DB_PATH


JSON_COLUMNS = {"artifacts_json", "speaker_summary_json", "warnings_json"}
JOB_COLUMN_DEFAULTS = {
    "workflow": "full",
    "speaker_mode": "auto",
    "voice_profile": "",
    "pacing_profile": "balanced",
    "preview_path": None,
    "subtitles_path": None,
    "cache_key": "",
    "artifact_base_key": "",
    "artifact_synth_key": "",
    "parent_job_id": None,
    "artifacts_json": {},
    "speaker_summary_json": [],
    "warnings_json": [],
}


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _column_names(conn: sqlite3.Connection, table_name: str) -> set[str]:
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {row["name"] for row in rows}


def _serialize_value(key: str, value: Any) -> Any:
    if key in JSON_COLUMNS and not isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    return value


def _deserialize_row(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    payload = dict(row)
    for key in JSON_COLUMNS:
        raw = payload.get(key)
        if raw in (None, ""):
            payload[key] = [] if key.endswith("summary_json") or key.endswith("warnings_json") else {}
            continue
        if isinstance(raw, str):
            try:
                payload[key] = json.loads(raw)
            except json.JSONDecodeError:
                payload[key] = raw
    return payload


def init_db():
    conn = get_connection()
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS dub_jobs (
            job_id               TEXT PRIMARY KEY,
            video_path           TEXT NOT NULL,
            source_lang          TEXT,
            target_lang          TEXT NOT NULL,
            mode                 TEXT NOT NULL DEFAULT 'full',
            workflow             TEXT NOT NULL DEFAULT 'full',
            speaker_mode         TEXT NOT NULL DEFAULT 'auto',
            voice_profile        TEXT,
            pacing_profile       TEXT NOT NULL DEFAULT 'balanced',
            status               TEXT NOT NULL DEFAULT 'queued',
            progress             INTEGER DEFAULT 0,
            current_step         TEXT,
            segments_total       INTEGER DEFAULT 0,
            segments_done        INTEGER DEFAULT 0,
            dubbed_path          TEXT,
            preview_path         TEXT,
            subtitles_path       TEXT,
            cache_key            TEXT,
            artifact_base_key    TEXT,
            artifact_synth_key   TEXT,
            parent_job_id        TEXT,
            artifacts_json       TEXT,
            speaker_summary_json TEXT,
            warnings_json        TEXT,
            error_msg            TEXT,
            created_at           DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at           DATETIME DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS dub_cache (
            id                   INTEGER PRIMARY KEY AUTOINCREMENT,
            cache_key            TEXT NOT NULL,
            video_path           TEXT NOT NULL,
            source_lang          TEXT,
            target_lang          TEXT NOT NULL,
            workflow             TEXT NOT NULL,
            dubbed_path          TEXT,
            preview_path         TEXT,
            subtitles_path       TEXT,
            artifact_base_key    TEXT,
            artifact_synth_key   TEXT,
            speaker_mode         TEXT,
            voice_profile        TEXT,
            pacing_profile       TEXT,
            artifacts_json       TEXT,
            speaker_summary_json TEXT,
            warnings_json        TEXT,
            created_at           DATETIME DEFAULT CURRENT_TIMESTAMP
        );
        """
    )

    # Lightweight migrations for existing local databases.
    job_columns = _column_names(conn, "dub_jobs")
    cache_columns = _column_names(conn, "dub_cache")

    job_migrations = {
        "workflow": "ALTER TABLE dub_jobs ADD COLUMN workflow TEXT NOT NULL DEFAULT 'full'",
        "speaker_mode": "ALTER TABLE dub_jobs ADD COLUMN speaker_mode TEXT NOT NULL DEFAULT 'auto'",
        "voice_profile": "ALTER TABLE dub_jobs ADD COLUMN voice_profile TEXT",
        "pacing_profile": "ALTER TABLE dub_jobs ADD COLUMN pacing_profile TEXT NOT NULL DEFAULT 'balanced'",
        "preview_path": "ALTER TABLE dub_jobs ADD COLUMN preview_path TEXT",
        "subtitles_path": "ALTER TABLE dub_jobs ADD COLUMN subtitles_path TEXT",
        "cache_key": "ALTER TABLE dub_jobs ADD COLUMN cache_key TEXT",
        "artifact_base_key": "ALTER TABLE dub_jobs ADD COLUMN artifact_base_key TEXT",
        "artifact_synth_key": "ALTER TABLE dub_jobs ADD COLUMN artifact_synth_key TEXT",
        "parent_job_id": "ALTER TABLE dub_jobs ADD COLUMN parent_job_id TEXT",
        "artifacts_json": "ALTER TABLE dub_jobs ADD COLUMN artifacts_json TEXT",
        "speaker_summary_json": "ALTER TABLE dub_jobs ADD COLUMN speaker_summary_json TEXT",
        "warnings_json": "ALTER TABLE dub_jobs ADD COLUMN warnings_json TEXT",
    }
    cache_migrations = {
        "cache_key": "ALTER TABLE dub_cache ADD COLUMN cache_key TEXT",
        "source_lang": "ALTER TABLE dub_cache ADD COLUMN source_lang TEXT",
        "workflow": "ALTER TABLE dub_cache ADD COLUMN workflow TEXT NOT NULL DEFAULT 'full'",
        "preview_path": "ALTER TABLE dub_cache ADD COLUMN preview_path TEXT",
        "subtitles_path": "ALTER TABLE dub_cache ADD COLUMN subtitles_path TEXT",
        "artifact_base_key": "ALTER TABLE dub_cache ADD COLUMN artifact_base_key TEXT",
        "artifact_synth_key": "ALTER TABLE dub_cache ADD COLUMN artifact_synth_key TEXT",
        "speaker_mode": "ALTER TABLE dub_cache ADD COLUMN speaker_mode TEXT",
        "voice_profile": "ALTER TABLE dub_cache ADD COLUMN voice_profile TEXT",
        "pacing_profile": "ALTER TABLE dub_cache ADD COLUMN pacing_profile TEXT",
        "artifacts_json": "ALTER TABLE dub_cache ADD COLUMN artifacts_json TEXT",
        "speaker_summary_json": "ALTER TABLE dub_cache ADD COLUMN speaker_summary_json TEXT",
        "warnings_json": "ALTER TABLE dub_cache ADD COLUMN warnings_json TEXT",
    }

    for column, statement in job_migrations.items():
        if column not in job_columns:
            conn.execute(statement)
    for column, statement in cache_migrations.items():
        if column not in cache_columns:
            conn.execute(statement)

    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_updated_at ON dub_jobs(updated_at DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_cache_key ON dub_jobs(cache_key)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_cache_key ON dub_cache(cache_key)")

    conn.commit()
    conn.close()


def create_job(
    job_id: str,
    video_path: str,
    source_lang: str,
    target_lang: str,
    workflow: str,
    *,
    speaker_mode: str = "auto",
    voice_profile: str = "",
    pacing_profile: str = "balanced",
    cache_key: str = "",
    artifact_base_key: str = "",
    artifact_synth_key: str = "",
    parent_job_id: str | None = None,
) -> None:
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO dub_jobs (
            job_id, video_path, source_lang, target_lang, mode, workflow,
            speaker_mode, voice_profile, pacing_profile, cache_key,
            artifact_base_key, artifact_synth_key, parent_job_id,
            artifacts_json, speaker_summary_json, warnings_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            job_id,
            video_path,
            source_lang,
            target_lang,
            workflow,
            workflow,
            speaker_mode,
            voice_profile,
            pacing_profile,
            cache_key,
            artifact_base_key,
            artifact_synth_key,
            parent_job_id,
            json.dumps({}, ensure_ascii=False),
            json.dumps([], ensure_ascii=False),
            json.dumps([], ensure_ascii=False),
        ),
    )
    conn.commit()
    conn.close()


def update_job(job_id: str, **fields: Any) -> None:
    if not fields:
        return
    fields["updated_at"] = datetime.utcnow().isoformat()
    serialized = {key: _serialize_value(key, value) for key, value in fields.items()}
    clause = ", ".join(f"{key} = ?" for key in serialized.keys())
    values = list(serialized.values()) + [job_id]
    conn = get_connection()
    conn.execute(f"UPDATE dub_jobs SET {clause} WHERE job_id = ?", values)
    conn.commit()
    conn.close()


def get_job(job_id: str) -> dict[str, Any] | None:
    conn = get_connection()
    row = conn.execute("SELECT * FROM dub_jobs WHERE job_id = ?", (job_id,)).fetchone()
    conn.close()
    job = _deserialize_row(row)
    if job:
        for key, default in JOB_COLUMN_DEFAULTS.items():
            job.setdefault(key, default)
    return job


def list_jobs(limit: int = 25) -> list[dict[str, Any]]:
    conn = get_connection()
    rows = conn.execute(
        "SELECT * FROM dub_jobs ORDER BY updated_at DESC LIMIT ?",
        (limit,),
    ).fetchall()
    conn.close()
    return [_deserialize_row(row) for row in rows if row is not None]


def find_latest_job_by_key(column: str, value: str, workflow: str | None = None) -> dict[str, Any] | None:
    if column not in {"artifact_base_key", "artifact_synth_key", "cache_key"}:
        raise ValueError(f"Unsupported lookup column: {column}")
    conn = get_connection()
    if workflow:
        row = conn.execute(
            f"SELECT * FROM dub_jobs WHERE {column} = ? AND workflow = ? ORDER BY created_at DESC LIMIT 1",
            (value, workflow),
        ).fetchone()
    else:
        row = conn.execute(
            f"SELECT * FROM dub_jobs WHERE {column} = ? ORDER BY created_at DESC LIMIT 1",
            (value,),
        ).fetchone()
    conn.close()
    return _deserialize_row(row)


def find_cached_result(cache_key: str) -> dict[str, Any] | None:
    conn = get_connection()
    row = conn.execute(
        "SELECT * FROM dub_cache WHERE cache_key = ? ORDER BY created_at DESC LIMIT 1",
        (cache_key,),
    ).fetchone()
    conn.close()
    return _deserialize_row(row)


def save_cached_result(
    *,
    cache_key: str,
    video_path: str,
    source_lang: str,
    target_lang: str,
    workflow: str,
    dubbed_path: str | None,
    preview_path: str | None,
    subtitles_path: str | None,
    artifact_base_key: str,
    artifact_synth_key: str,
    speaker_mode: str,
    voice_profile: str,
    pacing_profile: str,
    artifacts_json: Any,
    speaker_summary_json: Any,
    warnings_json: Any,
) -> None:
    conn = get_connection()
    conn.execute(
        """
        INSERT INTO dub_cache (
            cache_key, video_path, source_lang, target_lang, workflow,
            dubbed_path, preview_path, subtitles_path, artifact_base_key,
            artifact_synth_key, speaker_mode, voice_profile, pacing_profile,
            artifacts_json, speaker_summary_json, warnings_json
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            cache_key,
            video_path,
            source_lang,
            target_lang,
            workflow,
            dubbed_path,
            preview_path,
            subtitles_path,
            artifact_base_key,
            artifact_synth_key,
            speaker_mode,
            voice_profile,
            pacing_profile,
            json.dumps(artifacts_json, ensure_ascii=False),
            json.dumps(speaker_summary_json, ensure_ascii=False),
            json.dumps(warnings_json, ensure_ascii=False),
        ),
    )
    conn.commit()
    conn.close()


def get_all_cached() -> list[dict[str, Any]]:
    conn = get_connection()
    rows = conn.execute("SELECT * FROM dub_cache ORDER BY created_at DESC").fetchall()
    conn.close()
    return [_deserialize_row(row) for row in rows if row is not None]


def clear_cache() -> None:
    conn = get_connection()
    conn.execute("DELETE FROM dub_cache")
    conn.execute("DELETE FROM dub_jobs")
    conn.commit()
    conn.close()


init_db()

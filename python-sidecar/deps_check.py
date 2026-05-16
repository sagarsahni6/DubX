"""Runtime dependency probes for DubX sidecar health checks."""

from __future__ import annotations

import importlib.util
import os
import shutil
import subprocess
import sys
from typing import Any


def check_ffmpeg() -> dict[str, Any]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        return {"ok": False, "path": None, "version": None, "message": "ffmpeg not found on PATH"}
    try:
        result = subprocess.run(
            [ffmpeg, "-version"],
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
        first_line = (result.stdout or result.stderr or "").splitlines()[0] if result.stdout or result.stderr else ""
        return {"ok": True, "path": ffmpeg, "version": first_line, "message": "FFmpeg available"}
    except Exception as exc:
        return {"ok": False, "path": ffmpeg, "version": None, "message": str(exc)}


def check_python_runtime() -> dict[str, Any]:
    version = sys.version.split()[0]
    major, minor = sys.version_info[:2]
    ok = (major, minor) >= (3, 11)
    return {
        "ok": ok,
        "version": version,
        "executable": sys.executable,
        "message": "Python 3.11+" if ok else f"Python {version} is too old (need 3.11+)",
    }


def _module_installed(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except (ModuleNotFoundError, ValueError):
        return False


def check_python_packages() -> dict[str, Any]:
    required = ["fastapi", "uvicorn", "requests", "pydantic", "pydub"]
    missing = [name for name in required if not _module_installed(name)]
    return {
        "ok": len(missing) == 0,
        "missing": missing,
        "message": "All required packages installed" if not missing else f"Missing: {', '.join(missing)}",
    }


def check_pyannote() -> dict[str, Any]:
    available = _module_installed("pyannote.audio")
    hf_token = bool(os.environ.get("HF_TOKEN", "").strip())
    if available and hf_token:
        message = "Speaker diarization available"
    elif available:
        message = "pyannote installed; set HF_TOKEN for diarization models"
    else:
        message = "Optional: pip install -r requirements-optional.txt and set HF_TOKEN"
    return {"ok": available and hf_token, "available": available, "hf_token": hf_token, "message": message}


def check_database_writable(db_path) -> dict[str, Any]:
    try:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        test_file = db_path.parent / ".write_test"
        test_file.write_text("ok", encoding="utf-8")
        test_file.unlink(missing_ok=True)
        return {"ok": True, "path": str(db_path), "message": "Cache database writable"}
    except Exception as exc:
        return {"ok": False, "path": str(db_path), "message": str(exc)}


def run_all_checks(db_path) -> dict[str, Any]:
    ffmpeg = check_ffmpeg()
    python_rt = check_python_runtime()
    packages = check_python_packages()
    pyannote = check_pyannote()
    database = check_database_writable(db_path)
    checks = {
        "ffmpeg": ffmpeg,
        "python": python_rt,
        "python_packages": packages,
        "pyannote": pyannote,
        "database": database,
    }
    ready = (
        ffmpeg["ok"]
        and python_rt["ok"]
        and packages["ok"]
        and database["ok"]
    )
    return {"ready": ready, "checks": checks}

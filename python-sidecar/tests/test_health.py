"""Health and dependency check tests."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from deps_check import check_ffmpeg, check_python_runtime, check_python_packages, run_all_checks
from config import DB_PATH


def test_python_runtime_version():
    result = check_python_runtime()
    assert "version" in result
    assert "ok" in result


def test_run_all_checks_structure():
    payload = run_all_checks(DB_PATH)
    assert "ready" in payload
    assert "checks" in payload
    assert "ffmpeg" in payload["checks"]
    assert "python_packages" in payload["checks"]

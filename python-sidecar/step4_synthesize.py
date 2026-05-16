"""DubX Step 4: synthesize translated speech using NVIDIA Magpie TTS."""

from __future__ import annotations

import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Callable

import config


_THREAD_LOCAL = threading.local()


def _get_thread_session(api_key: str = ""):
    session = getattr(_THREAD_LOCAL, "session", None)
    auth_header = session.headers.get("Authorization") if session else None
    expected_header = config.get_headers(api_key).get("Authorization")
    if session is None or auth_header != expected_header:
        session = config.create_session(api_key)
        _THREAD_LOCAL.session = session
    return session


def synthesize_segment(
    segment: dict[str, Any],
    target_lang: str,
    *,
    api_key: str = "",
    output_dir: str | os.PathLike[str] | None = None,
    pacing: dict[str, Any] | None = None,
    session=None,
) -> dict[str, Any]:
    """Synthesize one segment and attach `audio_path`."""
    text = (segment.get("text") or "").strip()
    output_base = Path(output_dir or config.TTS_DIR)
    output_base.mkdir(parents=True, exist_ok=True)
    output_path = output_base / f"seg_{int(segment['id']):04d}.wav"

    if not text:
        segment["audio_path"] = None
        return segment

    if output_path.exists() and output_path.stat().st_size > 0:
        segment["audio_path"] = str(output_path)
        return segment

    session = session or _get_thread_session(api_key)
    pacing = pacing or config.get_pacing_profile(config.DEFAULT_PACING)
    voice = segment.get("voice") or (config.get_default_voice_profile(target_lang) or {}).get("voice")
    if not voice:
        raise RuntimeError(f"No TTS voice is configured for {target_lang}")

    url = f"{config.NIM_BASE_URL}/audio/speech"
    payload = {
        "model": config.MODEL_TTS,
        "input": text,
        "voice": voice,
        "response_format": "wav",
        "speed": float(pacing.get("tts_speed", 1.0)),
    }

    max_retries = 4
    for attempt in range(max_retries):
        try:
            response = session.post(url, json=payload, timeout=90)

            if response.status_code == 200:
                with output_path.open("wb") as handle:
                    handle.write(response.content)
                segment["audio_path"] = str(output_path)
                return segment

            if response.status_code == 429:
                wait_seconds = min(8, 2 * (attempt + 1))
                time.sleep(wait_seconds)
                continue

            if response.status_code == 401:
                raise RuntimeError("Invalid NVIDIA API key")

            raise RuntimeError(
                f"TTS API error ({response.status_code}): {response.text[:300]}"
            )
        except RuntimeError:
            raise
        except Exception as exc:
            err_name = type(exc).__name__
            # SSL fallback: if SSL fails, force verify=False and retry
            if ("SSL" in err_name or "ssl" in str(exc).lower()) and session.verify:
                session.verify = False
                print(f"[Step 4] SSL error on segment {segment['id']} — retrying with verify=False")
                continue
            if attempt < max_retries - 1:
                time.sleep(1 + attempt)
                continue
            raise RuntimeError(f"TTS failed for segment {segment['id']}: {exc}") from exc

    raise RuntimeError(f"TTS failed for segment {segment['id']} after retries")


def synthesize_all(
    segments: list[dict[str, Any]],
    target_lang: str,
    api_key: str = "",
    *,
    output_dir: str | os.PathLike[str] | None = None,
    progress_callback: Callable[[int, int], None] | None = None,
    concurrency: int = config.MAX_SYNTH_CONCURRENCY,
    pacing_profile: dict[str, Any] | None = None,
    cancel_check: Callable[[], None] | None = None,
) -> list[dict[str, Any]]:
    """Synthesize all segments with a bounded worker pool and deterministic reuse."""
    output_base = Path(output_dir or config.TTS_DIR)
    output_base.mkdir(parents=True, exist_ok=True)
    pacing_profile = pacing_profile or config.get_pacing_profile(config.DEFAULT_PACING)

    work_segments = [segment for segment in segments if (segment.get("text") or "").strip()]
    total = len(work_segments)
    if total == 0:
        return segments

    completed = 0
    future_map = {}

    def mark_progress() -> None:
        if progress_callback:
            progress_callback(completed, total)

    for segment in work_segments:
        output_path = output_base / f"seg_{int(segment['id']):04d}.wav"
        if output_path.exists() and output_path.stat().st_size > 0:
            segment["audio_path"] = str(output_path)
            completed += 1
            mark_progress()

    pending_segments = [segment for segment in work_segments if not segment.get("audio_path")]
    if not pending_segments:
        return segments

    worker_count = max(1, min(int(concurrency or 1), config.MAX_SYNTH_CONCURRENCY))
    with ThreadPoolExecutor(max_workers=worker_count) as executor:
        for segment in pending_segments:
            if cancel_check:
                cancel_check()
            future = executor.submit(
                synthesize_segment,
                segment,
                target_lang,
                api_key=api_key,
                output_dir=output_base,
                pacing=pacing_profile,
            )
            future_map[future] = segment

        for future in as_completed(future_map):
            if cancel_check:
                cancel_check()
            future.result()
            completed += 1
            mark_progress()

    return segments

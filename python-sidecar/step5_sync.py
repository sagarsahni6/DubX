"""DubX Step 5: time-stretch synthesized speech to fit the original timing."""

from __future__ import annotations

import os
import subprocess
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Callable

import config


def get_audio_duration(path: str) -> float:
    """Get duration of an audio file in seconds using ffprobe."""
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        path,
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        return float(result.stdout.strip())
    except (ValueError, subprocess.TimeoutExpired):
        return 0.0


def _build_atempo_chain(ratio: float) -> str:
    filters: list[str] = []
    remaining = ratio
    while remaining > 2.0:
        filters.append("atempo=2.0")
        remaining /= 2.0
    while remaining < 0.5:
        filters.append("atempo=0.5")
        remaining /= 0.5
    filters.append(f"atempo={remaining:.4f}")
    return ",".join(filters)


def time_stretch_segment(
    segment: dict[str, Any],
    *,
    output_dir: str | os.PathLike[str] | None = None,
    pacing_profile: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Stretch one segment and attach `synced_path` plus timing warnings."""
    audio_path = segment.get("audio_path")
    if not audio_path or not os.path.exists(audio_path):
        segment["synced_path"] = None
        return segment

    original_duration = max(0.0, float(segment.get("end", 0.0)) - float(segment.get("start", 0.0)))
    if original_duration <= 0:
        segment["synced_path"] = audio_path
        return segment

    tts_duration = get_audio_duration(audio_path)
    if tts_duration <= 0:
        segment["synced_path"] = audio_path
        return segment

    pacing = pacing_profile or config.get_pacing_profile(config.DEFAULT_PACING)
    padding_seconds = float(pacing.get("target_padding_ms", 0)) / 1000.0
    target_speech_duration = max(0.15, original_duration - padding_seconds)
    ratio = tts_duration / target_speech_duration
    max_stretch = max(1.01, float(pacing.get("max_stretch", 1.3)))
    min_ratio = 1.0 / max_stretch
    max_ratio = max_stretch

    warnings_out = segment.setdefault("warnings", [])
    clamped_ratio = ratio
    if ratio < min_ratio:
        clamped_ratio = min_ratio
        warnings_out.append(
            f"Segment {segment['id']} needed slower pacing than allowed; added trailing silence."
        )
    elif ratio > max_ratio:
        clamped_ratio = max_ratio
        warnings_out.append(
            f"Segment {segment['id']} exceeded pacing guard; trimmed to stay in sync."
        )

    if 0.98 <= clamped_ratio <= 1.02 and padding_seconds <= 0.01:
        segment["synced_path"] = audio_path
        return segment

    output_base = Path(output_dir or config.TTS_DIR)
    output_base.mkdir(parents=True, exist_ok=True)
    output_path = output_base / f"seg_{int(segment['id']):04d}_synced.wav"

    filters: list[str] = []
    if pacing.get("trim_leading_silence", True):
        filters.append("silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05")
    filters.append(_build_atempo_chain(clamped_ratio))
    filters.append(f"apad=pad_dur={original_duration:.3f}")
    filters.append(f"atrim=0:{original_duration:.3f}")
    filter_str = ",".join(filters)

    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        audio_path,
        "-filter:a",
        filter_str,
        "-ar",
        str(config.DUB_SAMPLE_RATE),
        "-ac",
        "1",
        str(output_path),
    ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=45)
        if result.returncode == 0 and output_path.exists():
            segment["synced_path"] = str(output_path)
        else:
            segment["synced_path"] = audio_path
            warnings_out.append(f"Segment {segment['id']} sync fell back to the raw TTS clip.")
    except subprocess.TimeoutExpired:
        segment["synced_path"] = audio_path
        warnings_out.append(f"Segment {segment['id']} sync timed out and used the raw TTS clip.")

    return segment


def time_stretch_all(
    segments: list[dict[str, Any]],
    *,
    output_dir: str | os.PathLike[str] | None = None,
    pacing_profile: dict[str, Any] | None = None,
    concurrency: int = config.MAX_SYNTH_CONCURRENCY,
    progress_callback: Callable[[int, int], None] | None = None,
    cancel_check: Callable[[], None] | None = None,
) -> list[dict[str, Any]]:
    """Time-stretch all synthesized clips with bounded parallelism."""
    work_segments = [segment for segment in segments if segment.get("audio_path")]
    total = len(work_segments)
    if total == 0:
        return segments

    completed = 0
    future_map = {}
    output_base = Path(output_dir or config.TTS_DIR)
    output_base.mkdir(parents=True, exist_ok=True)

    def mark_progress() -> None:
        if progress_callback:
            progress_callback(completed, total)

    for segment in work_segments:
        existing = output_base / f"seg_{int(segment['id']):04d}_synced.wav"
        if existing.exists() and existing.stat().st_size > 0:
            segment["synced_path"] = str(existing)
            completed += 1
            mark_progress()

    pending_segments = [segment for segment in work_segments if not segment.get("synced_path")]
    if not pending_segments:
        return segments

    worker_count = max(1, min(int(concurrency or 1), config.MAX_SYNTH_CONCURRENCY))
    with ThreadPoolExecutor(max_workers=worker_count) as executor:
        for segment in pending_segments:
            if cancel_check:
                cancel_check()
            future = executor.submit(
                time_stretch_segment,
                segment,
                output_dir=output_base,
                pacing_profile=pacing_profile,
            )
            future_map[future] = segment

        for future in as_completed(future_map):
            if cancel_check:
                cancel_check()
            future.result()
            completed += 1
            mark_progress()

    return segments


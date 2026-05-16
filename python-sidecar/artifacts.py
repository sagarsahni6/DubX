"""Artifact helpers for deterministic stage reuse and preview/full job outputs."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

import config


def ensure_dir(path: Path) -> Path:
    path.mkdir(parents=True, exist_ok=True)
    return path


def load_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def save_json(path: Path, payload: Any) -> Path:
    ensure_dir(path.parent)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    return path


def safe_slug(text: str) -> str:
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", text).strip("._-")
    return stem or "dubx"


def base_video_name(video_path: str) -> str:
    return safe_slug(Path(video_path).stem)


def build_keys(
    video_path: str,
    source_lang: str,
    target_lang: str,
    speaker_mode: str,
    voice_profile: str,
    pacing_profile: str,
    workflow: str,
    preview_range: dict[str, float] | None = None,
) -> dict[str, str]:
    asr_model = config.get_asr_model(source_lang)
    base_key = config.stable_hash(
        os.path.abspath(video_path),
        source_lang,
        target_lang,
        speaker_mode,
        asr_model,
        config.MODEL_TRANSLATE,
    )
    synth_key = config.stable_hash(
        base_key,
        config.MODEL_TTS,
        voice_profile or "default",
        pacing_profile,
    )
    preview_token = "full"
    if workflow == "preview" and preview_range:
        preview_token = f"{preview_range.get('start', 0.0):.2f}-{preview_range.get('end', 0.0):.2f}"
    job_key = config.stable_hash(synth_key, workflow, preview_token)
    cache_key = config.stable_hash(
        os.path.abspath(video_path),
        source_lang,
        target_lang,
        workflow,
        speaker_mode,
        voice_profile or "default",
        pacing_profile,
        asr_model,
        config.MODEL_TRANSLATE,
        config.MODEL_TTS,
        preview_token,
    )
    return {
        "base_key": base_key,
        "synth_key": synth_key,
        "job_key": job_key,
        "cache_key": cache_key,
    }


def get_base_dir(base_key: str) -> Path:
    return ensure_dir(config.ARTIFACTS_DIR / base_key)


def get_synth_dir(synth_key: str) -> Path:
    return ensure_dir(config.ARTIFACTS_DIR / synth_key)


def get_job_dir(job_key: str) -> Path:
    return ensure_dir(config.ARTIFACTS_DIR / job_key)


def get_base_paths(base_key: str) -> dict[str, Path]:
    base_dir = get_base_dir(base_key)
    return {
        "dir": base_dir,
        "audio": base_dir / "source.wav",
        "transcript": base_dir / "transcript.json",
        "translated": base_dir / "translated.json",
        "speakers": base_dir / "speakers.json",
        "metadata": base_dir / "metadata.json",
        "srt": base_dir / "subtitles.srt",
    }


def get_synth_paths(synth_key: str) -> dict[str, Path]:
    synth_dir = get_synth_dir(synth_key)
    return {
        "dir": synth_dir,
        "tts": ensure_dir(synth_dir / "tts"),
        "synced": ensure_dir(synth_dir / "synced"),
        "metadata": synth_dir / "metadata.json",
        "voice_plan": synth_dir / "voice_plan.json",
    }


def get_job_paths(job_key: str, workflow: str, video_path: str, target_lang: str) -> dict[str, Path]:
    job_dir = get_job_dir(job_key)
    base_name = base_video_name(video_path)
    suffix = f"{base_name}_{target_lang}_{workflow}"
    return {
        "dir": job_dir,
        "preview_audio": job_dir / f"{suffix}_preview.wav",
        "dubbed_audio": config.DUBBED_DIR / f"{suffix}_{job_key[:8]}.wav",
        "export_video": config.DUBBED_DIR / f"{suffix}_{job_key[:8]}.mp4",
        "srt": job_dir / f"{suffix}.srt",
        "metadata": job_dir / "job_metadata.json",
    }


def format_srt_time(seconds: float) -> str:
    hours = int(seconds // 3600)
    minutes = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    millis = int((seconds % 1) * 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{millis:03d}"


def build_srt(segments: list[dict[str, Any]]) -> str:
    rows: list[str] = []
    for index, segment in enumerate(segments, 1):
        rows.append(
            f"{index}\n"
            f"{format_srt_time(segment['start'])} --> {format_srt_time(segment['end'])}\n"
            f"{segment.get('text', '').strip()}\n"
        )
    return "\n".join(rows)


def write_srt(path: Path, segments: list[dict[str, Any]]) -> Path:
    ensure_dir(path.parent)
    with path.open("w", encoding="utf-8") as handle:
        handle.write(build_srt(segments))
    return path


def build_preview_range(current_time: float, total_duration: float, duration: float | None = None) -> dict[str, float]:
    preview_seconds = max(5.0, float(duration or config.DEFAULT_PREVIEW_SECONDS))
    if total_duration <= 0:
        return {"start": max(0.0, current_time), "end": max(0.0, current_time + preview_seconds), "duration": preview_seconds}
    start = max(0.0, min(current_time, total_duration))
    end = min(total_duration, start + preview_seconds)
    if end - start < preview_seconds and total_duration > preview_seconds:
        start = max(0.0, end - preview_seconds)
    return {"start": round(start, 3), "end": round(end, 3), "duration": round(end - start, 3)}


def overlaps_range(segment: dict[str, Any], start: float, end: float) -> bool:
    return float(segment.get("end", 0.0)) > start and float(segment.get("start", 0.0)) < end


def filter_segments_for_range(
    segments: list[dict[str, Any]],
    start: float,
    end: float,
) -> list[dict[str, Any]]:
    return [segment for segment in segments if overlaps_range(segment, start, end)]


def merge_segments_for_dubbing(
    segments: list[dict[str, Any]],
    max_chars: int = 180,
    max_duration: float = 12.0,
    max_gap: float = 0.4,
) -> list[dict[str, Any]]:
    if not segments:
        return []

    merged: list[dict[str, Any]] = []
    buffer: dict[str, Any] | None = None

    def flush() -> None:
        nonlocal buffer
        if buffer:
            buffer["text"] = re.sub(r"\s+", " ", buffer["text"]).strip()
            merged.append(buffer)
            buffer = None

    for segment in segments:
        clean_text = re.sub(r"\s+", " ", segment.get("text", "")).strip()
        if not clean_text:
            continue

        speaker = segment.get("speaker", "SPEAKER_00")
        if buffer is None:
            buffer = {
                "id": len(merged),
                "start": float(segment["start"]),
                "end": float(segment["end"]),
                "text": clean_text,
                "speaker": speaker,
                "source_ids": [segment.get("id", len(merged))],
            }
            continue

        gap = float(segment["start"]) - float(buffer["end"])
        candidate_text = f"{buffer['text']} {clean_text}".strip()
        punctuation_break = bool(re.search(r"[.!?][\"')\]]?$", buffer["text"]))
        too_long = len(candidate_text) > max_chars or (float(segment["end"]) - float(buffer["start"])) > max_duration
        same_speaker = buffer.get("speaker") == speaker

        if same_speaker and gap <= max_gap and not punctuation_break and not too_long:
            buffer["end"] = float(segment["end"])
            buffer["text"] = candidate_text
            buffer["source_ids"].append(segment.get("id", len(merged)))
            continue

        flush()
        buffer = {
            "id": len(merged),
            "start": float(segment["start"]),
            "end": float(segment["end"]),
            "text": clean_text,
            "speaker": speaker,
            "source_ids": [segment.get("id", len(merged))],
        }

    flush()
    return merged


def speaker_summary_from_segments(
    segments: list[dict[str, Any]],
    voice_plan: dict[str, dict[str, str]] | None = None,
) -> list[dict[str, Any]]:
    summary: dict[str, dict[str, Any]] = {}
    for segment in segments:
        speaker = segment.get("speaker", "SPEAKER_00")
        entry = summary.setdefault(
            speaker,
            {"speaker": speaker, "segments": 0, "duration": 0.0, "voice": None, "voice_label": None},
        )
        entry["segments"] += 1
        entry["duration"] += max(0.0, float(segment.get("end", 0.0)) - float(segment.get("start", 0.0)))

    for speaker, entry in summary.items():
        if voice_plan and speaker in voice_plan:
            entry["voice"] = voice_plan[speaker]["voice"]
            entry["voice_label"] = voice_plan[speaker]["label"]
        entry["duration"] = round(entry["duration"], 2)

    return sorted(summary.values(), key=lambda item: item["speaker"])


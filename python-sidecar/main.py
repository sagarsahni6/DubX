"""DubX FastAPI sidecar for speaker-aware dubbing workflows."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import sys
import uuid
import warnings
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

# ── Suppress SSL/TLS warnings globally ────────────────────────────────────
# The custom TLSAdapter in config.py handles SSL context directly.
# Do NOT inject truststore — it globally replaces Python's SSL context
# with Windows schannel, which also fails with network intermediaries.
import urllib3
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
warnings.filterwarnings("ignore", message="Unverified HTTPS request")
print("[DubX] SSL warnings suppressed; TLSAdapter handles SSL context")

import uvicorn
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import artifacts
import cache_db
import config
import deps_check
import job_queue
from diarize import assign_speakers_to_segments, diarize
from step1_extract import extract_audio
from step2_transcribe import transcribe
from step3_translate import translate_segments
from step4_synthesize import synthesize_all
from step5_sync import time_stretch_all
from step6_mux import build_dubbed_track, get_video_duration, mux_into_video


CANCELLED_JOBS: set[str] = set()
_JOB_EVENT_QUEUES: dict[str, list[asyncio.Queue]] = {}


class CancelledError(Exception):
    """Raised when a queued job is cancelled by the user."""


class PreviewRange(BaseModel):
    start: float = 0.0
    duration: float = config.DEFAULT_PREVIEW_SECONDS
    end: float | None = None


class DubRequest(BaseModel):
    video_path: str
    source_lang: str = "auto"
    target_lang: str = "hi"
    workflow: str = "full"
    speaker_mode: str = "auto"
    voice_profile: str = ""
    pacing_profile: str = "balanced"
    preview_range: PreviewRange | None = None
    api_key: str = ""


class SubtitleRequest(BaseModel):
    video_path: str
    source_lang: str = "auto"
    target_lang: str = "hi"
    speaker_mode: str = "auto"
    api_key: str = ""


class ValidateKeyRequest(BaseModel):
    api_key: str


class SidecarConfigRequest(BaseModel):
    synth_concurrency: int | None = None
    hf_token: str | None = None


def _broadcast_job_status(job_id: str) -> None:
    job = cache_db.get_job(job_id)
    if not job:
        return
    payload = _status_payload(job)
    queues = _JOB_EVENT_QUEUES.get(job_id, [])
    for queue in list(queues):
        try:
            queue.put_nowait(payload)
        except asyncio.QueueFull:
            pass


def _pipeline_runner(job_id: str, payload: dict[str, Any]) -> None:
    try:
        run_dub_pipeline(job_id, payload)
    finally:
        job_queue.complete(job_id)


@asynccontextmanager
async def lifespan(_: FastAPI):
    cache_db.init_db()
    job_queue.configure(_pipeline_runner)
    yield


app = FastAPI(title="DubX Sidecar", version="2.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _dedupe_warnings(warnings_in: list[str]) -> list[str]:
    deduped: list[str] = []
    for warning in warnings_in:
        clean = warning.strip()
        if clean and clean not in deduped:
            deduped.append(clean)
    return deduped


def _check_cancelled(job_id: str) -> None:
    if job_id in CANCELLED_JOBS:
        CANCELLED_JOBS.discard(job_id)
        raise CancelledError(f"Job {job_id} was cancelled")


def _file_exists(path: str | None) -> bool:
    return bool(path and os.path.exists(path))


def _resolve_preview_range(req: DubRequest) -> dict[str, float] | None:
    workflow = config.normalize_workflow(req.workflow)
    if workflow != "preview":
        return None
    total_duration = get_video_duration(req.video_path)
    start = req.preview_range.start if req.preview_range else 0.0
    duration = req.preview_range.duration if req.preview_range else config.DEFAULT_PREVIEW_SECONDS
    return artifacts.build_preview_range(start, total_duration, duration)


def _normalized_request(req: DubRequest) -> dict[str, Any]:
    workflow = config.normalize_workflow(req.workflow)
    speaker_mode = config.normalize_speaker_mode(req.speaker_mode)
    pacing_profile = config.normalize_pacing_profile(req.pacing_profile)
    voice_profile = req.voice_profile.strip().lower()
    if not voice_profile:
        default_profile = config.get_default_voice_profile(req.target_lang)
        voice_profile = default_profile["id"] if default_profile else ""

    preview_range = _resolve_preview_range(req)
    keys = artifacts.build_keys(
        req.video_path,
        req.source_lang,
        req.target_lang,
        speaker_mode,
        voice_profile,
        pacing_profile,
        workflow,
        preview_range,
    )

    return {
        "video_path": req.video_path,
        "source_lang": req.source_lang,
        "target_lang": req.target_lang,
        "workflow": workflow,
        "speaker_mode": speaker_mode,
        "voice_profile": voice_profile,
        "pacing_profile": pacing_profile,
        "preview_range": preview_range,
        "api_key": req.api_key,
        **keys,
    }


def _status_payload(job: dict[str, Any]) -> dict[str, Any]:
    dubbed_path = job.get("dubbed_path")
    if job.get("workflow") == "preview" and job.get("preview_path"):
        dubbed_path = job.get("preview_path")
    return {
        "job_id": job["job_id"],
        "status": job["status"],
        "progress": job["progress"],
        "current_step": job.get("current_step"),
        "segments_total": job.get("segments_total", 0),
        "segments_done": job.get("segments_done", 0),
        "dubbed_audio_path": dubbed_path,
        "preview_path": job.get("preview_path"),
        "subtitles_path": job.get("subtitles_path"),
        "workflow": job.get("workflow", job.get("mode", "full")),
        "speaker_summary": job.get("speaker_summary_json", []),
        "warnings": job.get("warnings_json", []),
        "artifacts_ready": bool(job.get("artifacts_json")),
        "cache_key": job.get("cache_key") or "",
        "error": job.get("error_msg"),
        "created_at": job.get("created_at"),
        "updated_at": job.get("updated_at"),
    }


def _read_job_artifacts(job: dict[str, Any]) -> dict[str, Any]:
    artifact_paths = job.get("artifacts_json") or {}
    transcript = None
    translation = None
    speaker_turns = None
    if artifact_paths.get("transcript") and Path(artifact_paths["transcript"]).exists():
        transcript = artifacts.load_json(Path(artifact_paths["transcript"]), {})
    if artifact_paths.get("translation") and Path(artifact_paths["translation"]).exists():
        translation = artifacts.load_json(Path(artifact_paths["translation"]), {})
    if artifact_paths.get("speaker_map") and Path(artifact_paths["speaker_map"]).exists():
        speaker_turns = artifacts.load_json(Path(artifact_paths["speaker_map"]), {})
    return {
        "job_id": job["job_id"],
        "workflow": job.get("workflow"),
        "outputs": {
            "dubbed_path": job.get("dubbed_path"),
            "preview_path": job.get("preview_path"),
            "subtitles_path": job.get("subtitles_path"),
        },
        "speaker_summary": job.get("speaker_summary_json", []),
        "warnings": job.get("warnings_json", []),
        "artifacts": artifact_paths,
        "transcript": transcript.get("segments") if isinstance(transcript, dict) else None,
        "translation": translation.get("segments") if isinstance(translation, dict) else None,
        "speaker_map": speaker_turns.get("turns") if isinstance(speaker_turns, dict) else None,
    }


def _cached_result_for_workflow(cached: dict[str, Any], workflow: str) -> str | None:
    if workflow == "preview":
        return cached.get("preview_path")
    if workflow == "subtitles":
        return cached.get("subtitles_path")
    return cached.get("dubbed_path")


def _update_job_stage(
    job_id: str,
    *,
    status: str,
    progress: int,
    current_step: str,
    segments_total: int | None = None,
    segments_done: int | None = None,
) -> None:
    fields: dict[str, Any] = {
        "status": status,
        "progress": progress,
        "current_step": current_step,
    }
    if segments_total is not None:
        fields["segments_total"] = segments_total
    if segments_done is not None:
        fields["segments_done"] = segments_done
    cache_db.update_job(job_id, **fields)
    _broadcast_job_status(job_id)


def _prepare_base_artifacts(
    job_id: str,
    payload: dict[str, Any],
    warnings_out: list[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, str]]:
    base_paths = artifacts.get_base_paths(payload["base_key"])
    transcript_payload = artifacts.load_json(base_paths["transcript"], default=None)
    translated_payload = artifacts.load_json(base_paths["translated"], default=None)
    speaker_payload = artifacts.load_json(base_paths["speakers"], default=None)

    if base_paths["audio"].exists():
        _update_job_stage(job_id, status="extracting", progress=10, current_step="Reusing extracted audio...")
        audio_path = str(base_paths["audio"])
    else:
        _update_job_stage(job_id, status="extracting", progress=6, current_step="Extracting audio...")
        _check_cancelled(job_id)
        audio_path = extract_audio(payload["video_path"], str(base_paths["audio"]))

    if transcript_payload:
        source_segments = transcript_payload.get("segments", [])
        speaker_summary = transcript_payload.get("speaker_summary", [])
        _update_job_stage(job_id, status="transcribing", progress=28, current_step="Reusing transcript artifacts...")
    else:
        _update_job_stage(job_id, status="transcribing", progress=18, current_step="Transcribing source audio...")
        _check_cancelled(job_id)
        raw_segments = transcribe(audio_path, payload["source_lang"], payload["api_key"])

        if payload["speaker_mode"] == "auto":
            _update_job_stage(job_id, status="speaker-mapping", progress=30, current_step="Mapping speakers...")
            turns = diarize(audio_path)
            if turns:
                raw_segments = assign_speakers_to_segments(raw_segments, turns)
                artifacts.save_json(base_paths["speakers"], {"turns": turns})
            else:
                raw_segments = assign_speakers_to_segments(raw_segments, [])
                warnings_out.append("Speaker diarization was unavailable, so DubX fell back to a single-speaker voice plan.")
                artifacts.save_json(base_paths["speakers"], {"turns": [], "fallback": True})
        else:
            raw_segments = assign_speakers_to_segments(raw_segments, [])
            artifacts.save_json(base_paths["speakers"], {"turns": [], "speaker_mode": "single"})

        source_segments = artifacts.merge_segments_for_dubbing(raw_segments)
        speaker_summary = artifacts.speaker_summary_from_segments(source_segments)
        artifacts.save_json(
            base_paths["transcript"],
            {
                "segments": source_segments,
                "speaker_summary": speaker_summary,
                "source_lang": payload["source_lang"],
                "speaker_mode": payload["speaker_mode"],
                "model": config.get_asr_model(payload["source_lang"]),
            },
        )

    if translated_payload:
        translated_segments = translated_payload.get("segments", [])
        _update_job_stage(job_id, status="translating", progress=48, current_step="Reusing translated artifacts...")
    else:
        total_segments = len(source_segments)
        _update_job_stage(
            job_id,
            status="translating",
            progress=34,
            current_step=f"Translating {total_segments} segments...",
            segments_total=total_segments,
            segments_done=0,
        )
        _check_cancelled(job_id)
        translated_segments: list[dict[str, Any]] = []
        chunk_size = 40
        lang_name = config.LANG_CODE_TO_NAME.get(payload["target_lang"], payload["target_lang"])
        for start_index in range(0, total_segments, chunk_size):
            _check_cancelled(job_id)
            chunk = source_segments[start_index : start_index + chunk_size]
            translated_chunk = translate_segments(chunk, lang_name, payload["api_key"])
            for original, translated in zip(chunk, translated_chunk):
                translated["speaker"] = original.get("speaker", "SPEAKER_00")
                translated["source_ids"] = original.get("source_ids", [])
            translated_segments.extend(translated_chunk)
            done = min(start_index + chunk_size, total_segments)
            progress = 34 + int((done / max(total_segments, 1)) * 16)
            _update_job_stage(
                job_id,
                status="translating",
                progress=progress,
                current_step=f"Translating segment {done} of {total_segments}...",
                segments_total=total_segments,
                segments_done=done,
            )
        artifacts.save_json(
            base_paths["translated"],
            {
                "segments": translated_segments,
                "target_lang": payload["target_lang"],
                "model": config.MODEL_TRANSLATE,
            },
        )

    if not speaker_payload:
        speaker_payload = {"turns": [], "speaker_mode": payload["speaker_mode"]}
        artifacts.save_json(base_paths["speakers"], speaker_payload)

    artifacts.write_srt(base_paths["srt"], translated_segments)
    artifacts.save_json(
        base_paths["metadata"],
        {
            "video_path": payload["video_path"],
            "source_lang": payload["source_lang"],
            "target_lang": payload["target_lang"],
            "speaker_mode": payload["speaker_mode"],
            "models": {
                "asr": config.get_asr_model(payload["source_lang"]),
                "translate": config.MODEL_TRANSLATE,
            },
        },
    )

    artifact_paths = {
        "audio": str(base_paths["audio"]),
        "transcript": str(base_paths["transcript"]),
        "translation": str(base_paths["translated"]),
        "speaker_map": str(base_paths["speakers"]),
        "srt": str(base_paths["srt"]),
        "base_metadata": str(base_paths["metadata"]),
    }
    return translated_segments, speaker_summary, artifact_paths


def _decorate_segments_with_voices(
    translated_segments: list[dict[str, Any]],
    payload: dict[str, Any],
    warnings_out: list[str],
) -> tuple[dict[str, dict[str, str]], list[dict[str, Any]]]:
    speaker_labels = [segment.get("speaker", "SPEAKER_00") for segment in translated_segments]
    voice_plan, voice_warnings = config.build_voice_plan(
        speaker_labels,
        payload["target_lang"],
        payload["voice_profile"],
        payload["speaker_mode"],
    )
    warnings_out.extend(voice_warnings)
    for segment in translated_segments:
        chosen_voice = voice_plan.get(segment.get("speaker", "SPEAKER_00"))
        if chosen_voice:
            segment["voice"] = chosen_voice["voice"]
            segment["voice_label"] = chosen_voice["label"]
    speaker_summary = artifacts.speaker_summary_from_segments(translated_segments, voice_plan)
    return voice_plan, speaker_summary


def _collect_segment_warnings(segments: list[dict[str, Any]]) -> list[str]:
    warnings_out: list[str] = []
    for segment in segments:
        for warning in segment.get("warnings", []):
            warnings_out.append(warning)
    return warnings_out


def _select_preview_segments(
    translated_segments: list[dict[str, Any]],
    preview_range: dict[str, float],
    warnings_out: list[str],
) -> list[dict[str, Any]]:
    selected = artifacts.filter_segments_for_range(
        translated_segments,
        preview_range["start"],
        preview_range["end"],
    )
    if selected:
        return selected

    fallback = [segment for segment in translated_segments if float(segment["start"]) >= preview_range["start"]][:3]
    if fallback:
        warnings_out.append("No speech was found inside the chosen preview window, so DubX previewed the next spoken segment.")
        return fallback

    warnings_out.append("The selected video does not appear to contain transcribed speech.")
    return []


def _save_job_outputs(
    job_id: str,
    payload: dict[str, Any],
    artifact_paths: dict[str, str],
    speaker_summary: list[dict[str, Any]],
    warnings_out: list[str],
    *,
    dubbed_path: str | None = None,
    preview_path: str | None = None,
    subtitles_path: str | None = None,
) -> None:
    cleaned_warnings = _dedupe_warnings(warnings_out)
    cache_db.update_job(
        job_id,
        status="done",
        progress=100,
        current_step="Complete!",
        dubbed_path=dubbed_path,
        preview_path=preview_path,
        subtitles_path=subtitles_path,
        artifacts_json=artifact_paths,
        speaker_summary_json=speaker_summary,
        warnings_json=cleaned_warnings,
    )
    cache_db.save_cached_result(
        cache_key=payload["cache_key"],
        video_path=payload["video_path"],
        source_lang=payload["source_lang"],
        target_lang=payload["target_lang"],
        workflow=payload["workflow"],
        dubbed_path=dubbed_path,
        preview_path=preview_path,
        subtitles_path=subtitles_path,
        artifact_base_key=payload["base_key"],
        artifact_synth_key=payload["synth_key"],
        speaker_mode=payload["speaker_mode"],
        voice_profile=payload["voice_profile"],
        pacing_profile=payload["pacing_profile"],
        artifacts_json=artifact_paths,
        speaker_summary_json=speaker_summary,
        warnings_json=cleaned_warnings,
    )
    _broadcast_job_status(job_id)


def run_dub_pipeline(job_id: str, payload: dict[str, Any]) -> None:
    warnings_out: list[str] = []
    _broadcast_job_status(job_id)
    try:
        workflow = payload["workflow"]
        total_duration = get_video_duration(payload["video_path"])
        translated_segments, speaker_summary, artifact_paths = _prepare_base_artifacts(job_id, payload, warnings_out)
        cache_db.update_job(
            job_id,
            artifacts_json=artifact_paths,
            speaker_summary_json=speaker_summary,
            warnings_json=_dedupe_warnings(warnings_out),
        )

        if workflow == "subtitles":
            job_paths = artifacts.get_job_paths(payload["job_key"], workflow, payload["video_path"], payload["target_lang"])
            srt_path = artifacts.write_srt(job_paths["srt"], translated_segments)
            artifact_paths["job_srt"] = str(srt_path)
            _save_job_outputs(
                job_id,
                payload,
                artifact_paths,
                speaker_summary,
                warnings_out,
                subtitles_path=str(srt_path),
            )
            return

        if not config.supports_tts_language(payload["target_lang"]):
            supported = ", ".join(sorted(config.MAGPIE_VOICE_PRESETS.keys()))
            raise RuntimeError(
                f"NVIDIA Magpie dubbing does not support '{payload['target_lang']}'. "
                f"Supported target languages: {supported}."
            )

        voice_plan, speaker_summary = _decorate_segments_with_voices(translated_segments, payload, warnings_out)
        synth_paths = artifacts.get_synth_paths(payload["synth_key"])
        artifacts.save_json(synth_paths["voice_plan"], voice_plan)
        artifact_paths["voice_plan"] = str(synth_paths["voice_plan"])
        artifact_paths["tts_dir"] = str(synth_paths["tts"])
        artifact_paths["synced_dir"] = str(synth_paths["synced"])
        artifact_paths["synth_metadata"] = str(synth_paths["metadata"])
        artifacts.save_json(
            synth_paths["metadata"],
            {
                "voice_profile": payload["voice_profile"],
                "speaker_mode": payload["speaker_mode"],
                "pacing_profile": payload["pacing_profile"],
                "workflow": workflow,
            },
        )
        cache_db.update_job(job_id, speaker_summary_json=speaker_summary)

        if workflow == "preview":
            preview_range = payload["preview_range"] or artifacts.build_preview_range(0.0, total_duration)
            target_segments = _select_preview_segments(translated_segments, preview_range, warnings_out)
        else:
            target_segments = translated_segments

        total_segments = len(target_segments)
        _update_job_stage(
            job_id,
            status="synthesizing",
            progress=62,
            current_step="Synthesizing speech...",
            segments_total=total_segments,
            segments_done=0,
        )
        _check_cancelled(job_id)

        pacing_profile = config.get_pacing_profile(payload["pacing_profile"])

        def tts_progress(done: int, total: int) -> None:
            progress = 62 + int((done / max(total, 1)) * 18)
            _update_job_stage(
                job_id,
                status="synthesizing",
                progress=progress,
                current_step=f"Synthesizing voice clips {done}/{total}...",
                segments_total=total_segments,
                segments_done=done,
            )

        synthesize_all(
            target_segments,
            payload["target_lang"],
            payload["api_key"],
            output_dir=synth_paths["tts"],
            progress_callback=tts_progress,
            concurrency=config.MAX_SYNTH_CONCURRENCY,
            pacing_profile=pacing_profile,
            cancel_check=lambda: _check_cancelled(job_id),
        )

        def sync_progress(done: int, total: int) -> None:
            progress = 82 + int((done / max(total, 1)) * 10)
            _update_job_stage(
                job_id,
                status="syncing",
                progress=progress,
                current_step=f"Synchronizing timing {done}/{total}...",
                segments_total=total_segments,
                segments_done=done,
            )

        _update_job_stage(job_id, status="syncing", progress=82, current_step="Synchronizing pacing...")
        time_stretch_all(
            target_segments,
            output_dir=synth_paths["synced"],
            pacing_profile=pacing_profile,
            concurrency=config.MAX_SYNTH_CONCURRENCY,
            progress_callback=sync_progress,
            cancel_check=lambda: _check_cancelled(job_id),
        )

        warnings_out.extend(_collect_segment_warnings(target_segments))
        _update_job_stage(job_id, status="finalizing", progress=94, current_step="Building the final track...")
        job_paths = artifacts.get_job_paths(payload["job_key"], workflow, payload["video_path"], payload["target_lang"])

        if workflow == "preview":
            preview_path = build_dubbed_track(target_segments, total_duration, str(job_paths["preview_audio"]))
            artifact_paths["preview_audio"] = preview_path
            _save_job_outputs(
                job_id,
                payload,
                artifact_paths,
                speaker_summary,
                warnings_out,
                dubbed_path=preview_path,
                preview_path=preview_path,
            )
            return

        dubbed_audio_path = build_dubbed_track(target_segments, total_duration, str(job_paths["dubbed_audio"]))
        artifact_paths["dubbed_audio"] = dubbed_audio_path

        if workflow == "export":
            export_path = mux_into_video(payload["video_path"], dubbed_audio_path, str(job_paths["export_video"]))
            artifact_paths["export_video"] = export_path
            _save_job_outputs(
                job_id,
                payload,
                artifact_paths,
                speaker_summary,
                warnings_out,
                dubbed_path=export_path,
            )
            return

        _save_job_outputs(
            job_id,
            payload,
            artifact_paths,
            speaker_summary,
            warnings_out,
            dubbed_path=dubbed_audio_path,
        )
    except CancelledError:
        cache_db.update_job(job_id, status="cancelled", current_step="Cancelled by user")
        _broadcast_job_status(job_id)
    except Exception as exc:
        cache_db.update_job(
            job_id,
            status="error",
            current_step=f"Error: {str(exc)[:120]}",
            error_msg=str(exc),
            warnings_json=_dedupe_warnings(warnings_out),
        )
        _broadcast_job_status(job_id)
        print(f"[Pipeline Error] Job {job_id}: {exc}")


@app.get("/health")
async def health():
    diagnostics = deps_check.run_all_checks(config.DB_PATH)
    return {
        "status": "ok" if diagnostics["ready"] else "degraded",
        "version": "2.0.0",
        "ready": diagnostics["ready"],
        "tts_languages": config.get_tts_supported_language_codes(),
        "synth_concurrency": config.MAX_SYNTH_CONCURRENCY,
        "queue": job_queue.snapshot().__dict__,
        **diagnostics,
    }


@app.get("/dub/queue")
async def dub_queue():
    snap = job_queue.snapshot()
    return {
        "active_job_id": snap.active_job_id,
        "queued_job_ids": snap.queued_job_ids,
        "queue_length": snap.queue_length,
    }


@app.post("/config")
async def update_config(req: SidecarConfigRequest):
    updated: dict[str, Any] = {}
    if req.synth_concurrency is not None:
        updated["synth_concurrency"] = config.set_max_synth_concurrency(req.synth_concurrency)
    if req.hf_token is not None:
        token = req.hf_token.strip()
        if token:
            os.environ["HF_TOKEN"] = token
        elif "HF_TOKEN" in os.environ:
            del os.environ["HF_TOKEN"]
        updated["hf_token_set"] = bool(token)
    return {"ok": True, **updated}


@app.get("/dub/stream/{job_id}")
async def stream_job(job_id: str):
    job = cache_db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    queue: asyncio.Queue = asyncio.Queue(maxsize=64)
    _JOB_EVENT_QUEUES.setdefault(job_id, []).append(queue)

    async def event_generator():
        try:
            yield f"data: {json.dumps(_status_payload(job))}\n\n"
            while True:
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=30.0)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                yield f"data: {json.dumps(payload)}\n\n"
                if payload.get("status") in {"done", "error", "cancelled"}:
                    break
        finally:
            listeners = _JOB_EVENT_QUEUES.get(job_id, [])
            if queue in listeners:
                listeners.remove(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )


@app.post("/validate-key")
async def validate_key(req: ValidateKeyRequest):
    try:
        session = config.create_session(req.api_key)
        response = session.get(f"{config.NIM_BASE_URL}/models", timeout=10)
        if response.status_code == 200:
            return {"valid": True, "message": "API key is valid"}
        if response.status_code in {401, 403}:
            return {"valid": False, "message": "Invalid API key"}
        return {"valid": False, "message": f"API error: {response.status_code}"}
    except Exception as exc:
        return {"valid": False, "message": f"Connection error: {exc}"}


def _start_job(normalized: dict[str, Any], background_tasks: BackgroundTasks) -> dict[str, Any]:
    cached = cache_db.find_cached_result(normalized["cache_key"])
    job_id = str(uuid.uuid4())
    parent_job_id = None
    if normalized["workflow"] in {"full", "export"}:
        preview_job = cache_db.find_latest_job_by_key("artifact_synth_key", normalized["synth_key"], workflow="preview")
        parent_job_id = preview_job["job_id"] if preview_job else None
    elif normalized["workflow"] == "subtitles":
        parent_job = cache_db.find_latest_job_by_key("artifact_base_key", normalized["base_key"])
        parent_job_id = parent_job["job_id"] if parent_job else None
    cache_db.create_job(
        job_id,
        normalized["video_path"],
        normalized["source_lang"],
        normalized["target_lang"],
        normalized["workflow"],
        speaker_mode=normalized["speaker_mode"],
        voice_profile=normalized["voice_profile"],
        pacing_profile=normalized["pacing_profile"],
        cache_key=normalized["cache_key"],
        artifact_base_key=normalized["base_key"],
        artifact_synth_key=normalized["synth_key"],
        parent_job_id=parent_job_id,
    )

    if cached:
        cached_output = _cached_result_for_workflow(cached, normalized["workflow"])
        if _file_exists(cached_output):
            cache_db.update_job(
                job_id,
                status="done",
                progress=100,
                current_step="Loaded from cache",
                dubbed_path=cached.get("dubbed_path"),
                preview_path=cached.get("preview_path"),
                subtitles_path=cached.get("subtitles_path"),
                artifacts_json=cached.get("artifacts_json", {}),
                speaker_summary_json=cached.get("speaker_summary_json", []),
                warnings_json=cached.get("warnings_json", []),
            )
            job = cache_db.get_job(job_id)
            payload = _status_payload(job)
            payload["cached"] = True
            _broadcast_job_status(job_id)
            return payload

    if normalized["api_key"]:
        os.environ["NVIDIA_API_KEY"] = normalized["api_key"]

    queue_info = job_queue.enqueue(job_id, normalized)
    snap = job_queue.snapshot()
    return {
        "job_id": job_id,
        "status": "queued",
        "cached": False,
        "queue_position": queue_info.get("queue_position", 0),
        "active_job_id": snap.active_job_id,
        "queue_length": snap.queue_length,
    }


@app.post("/dub")
async def start_dub(req: DubRequest, background_tasks: BackgroundTasks):
    normalized = _normalized_request(req)
    if normalized["workflow"] == "preview":
        return await preview_dub(req, background_tasks)
    return _start_job(normalized, background_tasks)


@app.post("/dub/preview")
async def preview_dub(req: DubRequest, background_tasks: BackgroundTasks):
    preview_request = req.model_copy(update={"workflow": "preview"})
    normalized = _normalized_request(preview_request)
    return _start_job(normalized, background_tasks)


@app.get("/dub/status/{job_id}")
async def dub_status(job_id: str):
    job = cache_db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return _status_payload(job)


@app.post("/dub/cancel/{job_id}")
async def cancel_dub(job_id: str):
    if job_queue.cancel_queued(job_id):
        cache_db.update_job(job_id, status="cancelled", current_step="Removed from queue")
        _broadcast_job_status(job_id)
        return {"cancelled": True, "removed_from_queue": True}
    CANCELLED_JOBS.add(job_id)
    cache_db.update_job(job_id, status="cancelled", current_step="Cancelling...")
    _broadcast_job_status(job_id)
    return {"cancelled": True, "removed_from_queue": False}


@app.get("/dub/cache")
async def get_cache():
    items = cache_db.get_all_cached()
    return {"items": items, "entries": items, "count": len(items)}


@app.get("/dub/jobs")
async def list_dub_jobs(limit: int = 25):
    jobs = cache_db.list_jobs(limit=limit)
    return {"items": [_status_payload(job) for job in jobs]}


@app.get("/dub/artifacts/{job_id}")
async def get_job_artifacts(job_id: str):
    job = cache_db.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return _read_job_artifacts(job)


@app.get("/voices")
async def get_voices(target_lang: str):
    voices = config.get_tts_profiles(target_lang)
    return {
        "target_lang": target_lang,
        "supported": bool(voices),
        "voices": voices,
        "default_voice_profile": voices[0]["id"] if voices else None,
    }


@app.delete("/cache/clear")
async def clear_cache():
    cache_db.clear_cache()
    for directory in [config.AUDIO_DIR, config.TTS_DIR, config.DUBBED_DIR, config.ARTIFACTS_DIR]:
        if directory.exists():
            shutil.rmtree(directory)
        directory.mkdir(parents=True, exist_ok=True)
    return {"cleared": True}


@app.post("/subtitles/generate")
async def generate_subtitles(req: SubtitleRequest):
    normalized = _normalized_request(
        DubRequest(
            video_path=req.video_path,
            source_lang=req.source_lang,
            target_lang=req.target_lang,
            workflow="subtitles",
            speaker_mode=req.speaker_mode,
            api_key=req.api_key,
        )
    )
    warnings_out: list[str] = []
    translated_segments, speaker_summary, artifact_paths = _prepare_base_artifacts("subtitles-inline", normalized, warnings_out)
    srt_text = artifacts.build_srt(translated_segments)
    return {
        "srt": srt_text,
        "segments": translated_segments,
        "speaker_summary": speaker_summary,
        "warnings": _dedupe_warnings(warnings_out),
        "artifacts": artifact_paths,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="DubX Sidecar Server")
    parser.add_argument("--port", type=int, default=7432)
    parser.add_argument("--host", type=str, default="127.0.0.1")
    args = parser.parse_args()

    print(f"[DubX Sidecar] Starting on {args.host}:{args.port}")
    uvicorn.run(app, host=args.host, port=args.port, log_level="info")

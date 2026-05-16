"""DubX Step 6: assemble dubbed audio and mux it into the source video."""

from __future__ import annotations

import os
import subprocess

import config


def get_video_duration(video_path: str) -> float:
    """Get duration of a video file in seconds using ffprobe."""
    cmd = [
        "ffprobe",
        "-v",
        "quiet",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        video_path,
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=15)
        return float(result.stdout.strip())
    except (ValueError, subprocess.TimeoutExpired):
        return 0.0


def build_dubbed_track(segments: list[dict], total_duration: float, output_path: str) -> str:
    """Place synced segments at their timestamps over a silent base track."""
    base_path = output_path + ".base.wav"
    cmd_base = [
        "ffmpeg",
        "-y",
        "-f",
        "lavfi",
        "-i",
        f"anullsrc=r={config.DUB_SAMPLE_RATE}:cl=mono",
        "-t",
        str(total_duration),
        "-acodec",
        "pcm_s16le",
        base_path,
    ]
    subprocess.run(cmd_base, capture_output=True, text=True, timeout=60)

    valid_segments = [seg for seg in segments if seg.get("synced_path") and os.path.exists(seg["synced_path"])]
    if not valid_segments:
        os.replace(base_path, output_path)
        return output_path

    inputs = ["-i", base_path]
    filter_parts = []
    mix_inputs = ["[0]"]

    for index, segment in enumerate(valid_segments):
        input_index = index + 1
        inputs.extend(["-i", segment["synced_path"]])
        start_ms = int(segment["start"] * 1000)
        filter_parts.append(f"[{input_index}]adelay={start_ms}|{start_ms}[s{index}]")
        mix_inputs.append(f"[s{index}]")

    total_inputs = len(valid_segments) + 1
    if total_inputs <= 32:
        filter_parts.append(
            f"{''.join(mix_inputs)}amix=inputs={total_inputs}:duration=first:dropout_transition=0:normalize=0,dynaudnorm=p=0.9:s=5[out]"
        )
        cmd = ["ffmpeg", "-y"] + inputs + [
            "-filter_complex",
            ";".join(filter_parts),
            "-map",
            "[out]",
            "-ar",
            str(config.DUB_SAMPLE_RATE),
            "-ac",
            "1",
            output_path,
        ]
        subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    else:
        batch_outputs = []
        batch_size = 30

        for batch_start in range(0, len(valid_segments), batch_size):
            batch = valid_segments[batch_start : batch_start + batch_size]
            batch_path = output_path + f".batch{batch_start}.wav"
            batch_inputs = ["-i", base_path]
            batch_filters = []
            batch_mix = ["[0]"]

            for inner_index, segment in enumerate(batch):
                batch_inputs.extend(["-i", segment["synced_path"]])
                start_ms = int(segment["start"] * 1000)
                batch_filters.append(f"[{inner_index + 1}]adelay={start_ms}|{start_ms}[s{inner_index}]")
                batch_mix.append(f"[s{inner_index}]")

            batch_filters.append(
                f"{''.join(batch_mix)}amix=inputs={len(batch) + 1}:duration=first:dropout_transition=0:normalize=0,dynaudnorm=p=0.9:s=5[out]"
            )
            cmd = ["ffmpeg", "-y"] + batch_inputs + [
                "-filter_complex",
                ";".join(batch_filters),
                "-map",
                "[out]",
                "-ar",
                str(config.DUB_SAMPLE_RATE),
                "-ac",
                "1",
                batch_path,
            ]
            subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            batch_outputs.append(batch_path)

        if len(batch_outputs) == 1:
            os.replace(batch_outputs[0], output_path)
        else:
            merge_inputs = []
            merge_mix = []
            for index, batch_path in enumerate(batch_outputs):
                merge_inputs.extend(["-i", batch_path])
                merge_mix.append(f"[{index}]")

            merge_filter = f"{''.join(merge_mix)}amix=inputs={len(batch_outputs)}:duration=longest:normalize=0,dynaudnorm=p=0.9:s=5[out]"
            cmd = ["ffmpeg", "-y"] + merge_inputs + [
                "-filter_complex",
                merge_filter,
                "-map",
                "[out]",
                "-ar",
                str(config.DUB_SAMPLE_RATE),
                "-ac",
                "1",
                output_path,
            ]
            subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            for batch_path in batch_outputs:
                if os.path.exists(batch_path):
                    os.remove(batch_path)

    if os.path.exists(base_path):
        os.remove(base_path)

    print(f"[Step 6] Built dubbed track: {output_path}")
    return output_path


def mux_into_video(video_path: str, dubbed_audio_path: str, output_path: str) -> str:
    """Mux dubbed audio into video without re-encoding the source video stream."""
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        video_path,
        "-i",
        dubbed_audio_path,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-shortest",
        output_path,
    ]

    result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    if result.returncode != 0:
        raise RuntimeError(f"Mux failed: {result.stderr[-500:]}")

    print(f"[Step 6] Muxed video: {output_path}")
    return output_path


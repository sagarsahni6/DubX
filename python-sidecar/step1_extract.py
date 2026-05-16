"""DubX — Step 1: Extract audio from video using FFmpeg."""

import os
import subprocess
import uuid
from pathlib import Path

from config import AUDIO_DIR


def extract_audio(video_path: str, output_path: str | None = None) -> str:
    """
    Extract audio from video as 16kHz mono PCM WAV.
    Returns path to extracted WAV file.
    Raises RuntimeError if FFmpeg fails.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video not found: {video_path}")

    if output_path:
        output_path = str(Path(output_path))
        Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    else:
        output_name = f"{uuid.uuid4().hex[:12]}.wav"
        output_path = os.path.join(AUDIO_DIR, output_name)

    cmd = [
        "ffmpeg", "-y",
        "-i", video_path,
        "-vn",                    # No video
        "-acodec", "pcm_s16le",   # PCM 16-bit little-endian
        "-ar", "16000",           # 16kHz sample rate
        "-ac", "1",               # Mono
        output_path,
    ]

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=300,  # 5 minute timeout
        )
        if result.returncode != 0:
            raise RuntimeError(f"FFmpeg extraction failed: {result.stderr[-500:]}")
    except FileNotFoundError:
        raise RuntimeError(
            "FFmpeg not found. Please install FFmpeg and add it to your PATH. "
            "Download from: https://ffmpeg.org/download.html"
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("Audio extraction timed out (>5 minutes)")

    if not os.path.exists(output_path):
        raise RuntimeError("FFmpeg did not produce output file")

    print(f"[Step 1] Extracted audio: {output_path}")
    return output_path

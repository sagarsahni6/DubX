"""DubX — Speaker Diarization using pyannote.audio.

This module provides speaker diarization to assign speaker labels
to transcribed segments. It identifies WHO is speaking in each segment,
enabling future multi-voice TTS (different voice per speaker).

NOTE: Requires pyannote.audio and torch to be installed:
  pip install pyannote.audio torch torchaudio
  Also requires a Hugging Face token for pyannote models.
"""

import os

# Lazy imports — only load heavy dependencies when needed
_pipeline = None


def _get_pipeline():
    """Lazy-load the diarization pipeline."""
    global _pipeline
    if _pipeline is None:
        try:
            from pyannote.audio import Pipeline
            hf_token = os.environ.get("HF_TOKEN", "")
            _pipeline = Pipeline.from_pretrained(
                "pyannote/speaker-diarization-3.1",
                use_auth_token=hf_token,
            )
            print("[Diarize] Pipeline loaded successfully")
        except ImportError:
            print("[Diarize] pyannote.audio not installed. "
                  "Install with: pip install pyannote.audio torch torchaudio")
            return None
        except Exception as e:
            print(f"[Diarize] Failed to load pipeline: {e}")
            return None
    return _pipeline


def diarize(audio_path: str) -> list[dict]:
    """
    Run speaker diarization on an audio file.

    Returns list of speaker turns:
    [{"start": 0.0, "end": 3.5, "speaker": "SPEAKER_00"}, ...]
    """
    pipeline = _get_pipeline()
    if pipeline is None:
        print("[Diarize] Skipping diarization (pipeline not available)")
        return []

    try:
        diarization = pipeline(audio_path)
        turns = []
        for turn, _, speaker in diarization.itertracks(yield_label=True):
            turns.append({
                "start": round(turn.start, 3),
                "end": round(turn.end, 3),
                "speaker": speaker,
            })
        print(f"[Diarize] Found {len(set(t['speaker'] for t in turns))} speakers, "
              f"{len(turns)} turns")
        return turns
    except Exception as e:
        print(f"[Diarize] Error: {e}")
        return []


def assign_speakers_to_segments(segments: list[dict],
                                 speaker_turns: list[dict]) -> list[dict]:
    """
    Assign speaker labels to transcription segments based on
    overlap with diarization turns.

    Each segment gets a "speaker" field added.
    """
    if not speaker_turns:
        # No diarization data, assign default speaker
        for seg in segments:
            seg["speaker"] = "SPEAKER_00"
        return segments

    for seg in segments:
        seg_start = seg["start"]
        seg_end = seg["end"]
        best_speaker = "SPEAKER_00"
        best_overlap = 0

        for turn in speaker_turns:
            # Calculate overlap
            overlap_start = max(seg_start, turn["start"])
            overlap_end = min(seg_end, turn["end"])
            overlap = max(0, overlap_end - overlap_start)

            if overlap > best_overlap:
                best_overlap = overlap
                best_speaker = turn["speaker"]

        seg["speaker"] = best_speaker

    return segments

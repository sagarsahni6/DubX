"""DubX — Step 2: Transcribe audio using NVIDIA NIM ASR."""

import os
import time
from config import NIM_BASE_URL, MODEL_ASR, MODEL_ASR_MULTI, get_headers, create_session

# Note: truststore is injected once at sidecar startup (main.py)


class AuthError(Exception):
    pass


class TranscriptionError(Exception):
    pass


def transcribe(audio_path: str, source_lang: str = "auto",
               api_key: str = "") -> list[dict]:
    """
    Transcribe audio using NVIDIA NIM ASR API.
    Returns list of segments: [{"id": 0, "start": 0.0, "end": 2.4, "text": "..."}]
    """
    if not os.path.exists(audio_path):
        raise TranscriptionError(f"Audio file not found: {audio_path}")

    file_size_mb = os.path.getsize(audio_path) / (1024 * 1024)
    print(f"[Step 2] Uploading audio ({file_size_mb:.1f} MB) to NIM ASR...")

    model = MODEL_ASR if source_lang in ("en", "auto") else MODEL_ASR_MULTI
    url = f"{NIM_BASE_URL}/audio/transcriptions"

    # Use create_session for proper SSL handling, retry adapter, and auth headers
    session = create_session(api_key)
    # Remove Content-Type so requests sets multipart boundary automatically
    session.headers.pop("Content-Type", None)

    max_retries = 4
    ssl_fallback_used = False

    for attempt in range(max_retries):
        try:
            with open(audio_path, "rb") as f:
                files = {"file": ("audio.wav", f, "audio/wav")}
                data = {
                    "model": model,
                    "response_format": "verbose_json",
                    "timestamp_granularities[]": "segment",
                }
                if source_lang and source_lang != "auto":
                    data["language"] = source_lang

                print(f"[Step 2] Attempt {attempt + 1}/{max_retries} (verify={session.verify})")
                # Longer timeout for large audio uploads
                response = session.post(
                    url, files=files, data=data, timeout=300
                )

            if response.status_code == 200:
                result = response.json()
                segments = result.get("segments", [])
                parsed = []
                for i, seg in enumerate(segments):
                    parsed.append({
                        "id": i,
                        "start": seg.get("start", 0.0),
                        "end": seg.get("end", 0.0),
                        "text": seg.get("text", "").strip(),
                    })
                print(f"[Step 2] Transcribed {len(parsed)} segments")
                return parsed

            elif response.status_code == 401:
                raise AuthError(
                    "Invalid NVIDIA API key. Please check your key in Settings."
                )
            elif response.status_code == 402:
                raise TranscriptionError(
                    "NVIDIA API credits exhausted. Add credits at build.nvidia.com."
                )
            elif response.status_code == 404:
                raise TranscriptionError(
                    f"ASR model not found. The model '{model}' may not be available. "
                    f"Response: {response.text[:300]}"
                )
            elif response.status_code == 429:
                wait = 5 * (attempt + 1)
                print(f"[Step 2] Rate limited. Waiting {wait}s...")
                time.sleep(wait)
                continue
            else:
                raise TranscriptionError(
                    f"ASR API error ({response.status_code}): "
                    f"{response.text[:500]}"
                )

        except (AuthError, TranscriptionError):
            raise
        except Exception as e:
            err_name = type(e).__name__
            print(f"[Step 2] {err_name}: {str(e)[:200]}")

            # SSL fallback: if SSL fails, force verify=False and retry immediately
            if "SSL" in err_name or "ssl" in str(e).lower():
                if not ssl_fallback_used:
                    ssl_fallback_used = True
                    session.verify = False
                    print("[Step 2] SSL error detected — retrying with verify=False")
                    continue

            if attempt < max_retries - 1:
                wait = 3 * (attempt + 1)
                print(f"[Step 2] Retrying in {wait}s... ({attempt + 1}/{max_retries})")
                time.sleep(wait)
                continue
            raise TranscriptionError(
                f"Cannot connect to NVIDIA ASR API after {max_retries} attempts. "
                f"Last error: {err_name}. "
                f"Possible causes: VPN/proxy blocking, antivirus HTTPS scanning, "
                f"or network firewall. Try disabling them or using a different network."
            )

    raise TranscriptionError("ASR failed after all retry attempts")


"""DubX — Step 3: Translate segments using NVIDIA NIM LLM."""

import json
import re
import time
from config import NIM_BASE_URL, MODEL_TRANSLATE, create_session

TRANSLATION_SYSTEM_PROMPT = """You are a professional film dubbing translator.
Input: JSON array of subtitle segments [{"id": int, "start": float, "end": float, "text": str}]
Task: Translate all "text" fields to {target_lang}
Rules:
- Preserve exact JSON structure and all id/start/end values unchanged
- Make translations natural and conversational (spoken, not written)
- Match emotional tone and pacing of original
- Keep translated text roughly same length as original (±20%) for lip sync
- Return ONLY valid JSON array, no markdown, no explanation"""


def translate_segments(segments: list[dict], target_lang: str,
                       api_key: str = "") -> list[dict]:
    """
    Translate segment texts using NVIDIA NIM Nemotron.
    Returns translated segments with same structure.
    """
    if not segments:
        return []

    session = create_session(api_key)
    url = f"{NIM_BASE_URL}/chat/completions"

    system_prompt = TRANSLATION_SYSTEM_PROMPT.replace("{target_lang}", target_lang)

    # Clean segments for API (only send needed fields)
    clean_segments = [
        {"id": s["id"], "start": s["start"], "end": s["end"], "text": s["text"]}
        for s in segments
    ]

    payload = {
        "model": MODEL_TRANSLATE,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(clean_segments, ensure_ascii=False)},
        ],
        "temperature": 0.2,
        "max_tokens": 8192,
    }

    max_retries = 3
    for attempt in range(max_retries):
        try:
            response = session.post(url, json=payload, timeout=120)

            if response.status_code == 200:
                result = response.json()
                content = result["choices"][0]["message"]["content"]

                # Strip markdown code fences if present
                content = re.sub(r'^```(?:json)?\s*\n?', '', content.strip())
                content = re.sub(r'\n?```\s*$', '', content.strip())

                translated = json.loads(content)

                # Validate structure
                if not isinstance(translated, list):
                    raise ValueError("Translation did not return a JSON array")

                # Merge with original timing data
                for orig, trans in zip(segments, translated):
                    trans["start"] = orig["start"]
                    trans["end"] = orig["end"]
                    trans["id"] = orig["id"]

                print(f"[Step 3] Translated {len(translated)} segments to {target_lang}")
                return translated

            elif response.status_code == 429:
                wait = 5 * (attempt + 1)
                print(f"[Step 3] Rate limited. Retrying in {wait}s...")
                time.sleep(wait)
                continue

            elif response.status_code == 401:
                raise RuntimeError("Invalid NVIDIA API key")

            else:
                raise RuntimeError(
                    f"Translation API error ({response.status_code}): "
                    f"{response.text[:500]}"
                )

        except json.JSONDecodeError as e:
            if attempt < max_retries - 1:
                print(f"[Step 3] JSON parse error, retrying... ({e})")
                continue
            raise RuntimeError(f"Failed to parse translation response: {e}")

        except Exception as e:
            # SSL fallback: if SSL fails, force verify=False and retry
            err_name = type(e).__name__
            if ("SSL" in err_name or "ssl" in str(e).lower()) and session.verify:
                session.verify = False
                print(f"[Step 3] SSL error — retrying with verify=False")
                continue
            if attempt < max_retries - 1:
                print(f"[Step 3] {err_name}: {e}. Retrying...")
                time.sleep(3)
                continue
            raise RuntimeError(f"Translation failed: {e}")

    raise RuntimeError("Translation failed after all retries")

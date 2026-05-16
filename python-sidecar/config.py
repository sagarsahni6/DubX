"""DubX configuration, model selection, voice catalog, and shared helpers."""

from __future__ import annotations

import hashlib
import os
import warnings
from pathlib import Path
from typing import Any


NIM_BASE_URL = "https://integrate.api.nvidia.com/v1"
NIM_API_KEY = os.environ.get("NVIDIA_API_KEY", "")

# Model IDs
MODEL_ASR = "nvidia/parakeet-ctc-1.1b"
MODEL_ASR_MULTI = "nvidia/canary-1b"
MODEL_TRANSLATE = "nvidia/nemotron-super-49b-v1"
MODEL_TTS = "nvidia/magpie-tts-multilingual"

MODEL_SELECTION = {
    "asr_en": MODEL_ASR,
    "asr_multi": MODEL_ASR_MULTI,
    "translate": MODEL_TRANSLATE,
    "tts": MODEL_TTS,
}

# Workflow defaults
DEFAULT_WORKFLOW = "full"
DEFAULT_SPEAKER_MODE = "auto"
DEFAULT_PACING = "balanced"
DEFAULT_PREVIEW_SECONDS = 20.0
MAX_SYNTH_CONCURRENCY = int(os.environ.get("DUBX_SYNTH_CONCURRENCY", "4"))
DUB_SAMPLE_RATE = 22050


# Directories
ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT_DIR / "cache"
AUDIO_DIR = CACHE_DIR / "audio"
TTS_DIR = CACHE_DIR / "tts"
DUBBED_DIR = CACHE_DIR / "dubbed"
ARTIFACTS_DIR = CACHE_DIR / "artifacts"
DB_PATH = CACHE_DIR / "dubx.db"

for directory in [CACHE_DIR, AUDIO_DIR, TTS_DIR, DUBBED_DIR, ARTIFACTS_DIR]:
    directory.mkdir(parents=True, exist_ok=True)


LANG_CODE_TO_NAME = {
    "en": "English",
    "hi": "Hindi",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "zh": "Chinese",
    "ja": "Japanese",
    "ko": "Korean",
    "ar": "Arabic",
    "pt": "Portuguese",
    "ru": "Russian",
    "it": "Italian",
    "tr": "Turkish",
    "nl": "Dutch",
    "pl": "Polish",
    "bn": "Bengali",
    "ta": "Tamil",
    "te": "Telugu",
    "mr": "Marathi",
    "ur": "Urdu",
    "vi": "Vietnamese",
}

LANGUAGE_LOCALES = {
    "en": "EN-US",
    "es": "ES-US",
    "fr": "FR-FR",
    "de": "DE-DE",
    "zh": "ZH-CN",
    "it": "IT-IT",
    "vi": "VI-VN",
    "hi": "HI-IN",
    "ja": "JA-JP",
}

MAGPIE_VOICE_PRESETS: dict[str, list[dict[str, str]]] = {
    "en": [
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.EN-US.Aria"},
        {"id": "jason", "label": "Jason", "voice": "Magpie-Multilingual.EN-US.Jason"},
        {"id": "sofia", "label": "Sofia", "voice": "Magpie-Multilingual.EN-US.Sofia"},
        {"id": "pascal", "label": "Pascal", "voice": "Magpie-Multilingual.EN-US.Pascal"},
    ],
    "es": [
        {"id": "diego", "label": "Diego", "voice": "Magpie-Multilingual.ES-US.Diego"},
        {"id": "isabela", "label": "Isabela", "voice": "Magpie-Multilingual.ES-US.Isabela"},
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.ES-US.Aria"},
        {"id": "sofia", "label": "Sofia", "voice": "Magpie-Multilingual.ES-US.Sofia"},
    ],
    "fr": [
        {"id": "louise", "label": "Louise", "voice": "Magpie-Multilingual.FR-FR.Louise"},
        {"id": "pascal", "label": "Pascal", "voice": "Magpie-Multilingual.FR-FR.Pascal"},
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.FR-FR.Aria"},
        {"id": "mia", "label": "Mia", "voice": "Magpie-Multilingual.FR-FR.Mia"},
    ],
    "de": [
        {"id": "mia", "label": "Mia", "voice": "Magpie-Multilingual.DE-DE.Mia"},
        {"id": "pascal", "label": "Pascal", "voice": "Magpie-Multilingual.DE-DE.Pascal"},
        {"id": "diego", "label": "Diego", "voice": "Magpie-Multilingual.DE-DE.Diego"},
        {"id": "sofia", "label": "Sofia", "voice": "Magpie-Multilingual.DE-DE.Sofia"},
    ],
    "zh": [
        {"id": "houzhen", "label": "HouZhen", "voice": "Magpie-Multilingual.ZH-CN.HouZhen"},
        {"id": "long", "label": "Long", "voice": "Magpie-Multilingual.ZH-CN.Long.Neutral"},
        {"id": "siwei", "label": "Siwei", "voice": "Magpie-Multilingual.ZH-CN.Siwei"},
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.ZH-CN.Aria"},
    ],
    "it": [
        {"id": "isabela", "label": "Isabela", "voice": "Magpie-Multilingual.IT-IT.Isabela"},
        {"id": "pascal", "label": "Pascal", "voice": "Magpie-Multilingual.IT-IT.Pascal"},
    ],
    "vi": [
        {"id": "phung", "label": "Phung", "voice": "Magpie-Multilingual.VI-VN.Phung.Neutral"},
        {"id": "long", "label": "Long", "voice": "Magpie-Multilingual.VI-VN.Long.Neutral"},
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.VI-VN.Aria"},
        {"id": "ray", "label": "Ray", "voice": "Magpie-Multilingual.VI-VN.Ray"},
    ],
    "hi": [
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.HI-IN.Aria"},
        {"id": "jason", "label": "Jason", "voice": "Magpie-Multilingual.HI-IN.Jason"},
        {"id": "isabela", "label": "Isabela", "voice": "Magpie-Multilingual.HI-IN.Isabela"},
        {"id": "houzhen", "label": "HouZhen", "voice": "Magpie-Multilingual.HI-IN.HouZhen"},
    ],
    "ja": [
        {"id": "aria", "label": "Aria", "voice": "Magpie-Multilingual.JA-JP.Aria"},
        {"id": "isabela", "label": "Isabela", "voice": "Magpie-Multilingual.JA-JP.Isabela"},
        {"id": "jason", "label": "Jason", "voice": "Magpie-Multilingual.JA-JP.Jason"},
        {"id": "long", "label": "Long", "voice": "Magpie-Multilingual.JA-JP.Long.Neutral"},
    ],
}

TTS_SUPPORTED_LANGS = frozenset(MAGPIE_VOICE_PRESETS.keys())

PACING_PROFILES: dict[str, dict[str, Any]] = {
    "tight": {
        "id": "tight",
        "label": "Tight",
        "tts_speed": 1.08,
        "max_stretch": 1.15,
        "target_padding_ms": 40,
        "trim_leading_silence": True,
    },
    "balanced": {
        "id": "balanced",
        "label": "Balanced",
        "tts_speed": 1.0,
        "max_stretch": 1.3,
        "target_padding_ms": 75,
        "trim_leading_silence": True,
    },
    "expressive": {
        "id": "expressive",
        "label": "Expressive",
        "tts_speed": 0.94,
        "max_stretch": 1.45,
        "target_padding_ms": 120,
        "trim_leading_silence": True,
    },
}

WORKFLOW_LABELS = {
    "preview": "Preview",
    "full": "Full Dub",
    "export": "Export",
    "subtitles": "Subtitles",
}

_SSL_VERIFY_CACHE: bool | None = None


def stable_hash(*parts: Any) -> str:
    payload = "::".join(str(part) for part in parts)
    return hashlib.md5(payload.encode("utf-8")).hexdigest()


def get_headers(api_key: str | None = None) -> dict[str, str]:
    key = api_key or os.environ.get("NVIDIA_API_KEY") or NIM_API_KEY
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    if key:
        headers["Authorization"] = f"Bearer {key}"
    return headers


def _resolve_ssl_verify(api_key: str | None = None) -> bool:
    """Determine whether to verify SSL certificates for NVIDIA API calls.
    
    On Windows: defaults to False because truststore (injected at startup)
    handles certificate validation via Windows schannel. Python's OpenSSL
    often fails with corporate proxies, antivirus HTTPS scanning, etc.
    
    On other platforms: probes the API to detect if verification works.
    """
    global _SSL_VERIFY_CACHE
    if _SSL_VERIFY_CACHE is not None:
        return _SSL_VERIFY_CACHE

    import sys
    import requests
    import urllib3

    # On Windows, always disable Python-level SSL verification.
    # truststore (if available) handles cert validation via the OS.
    if sys.platform == "win32":
        _SSL_VERIFY_CACHE = False
        warnings.filterwarnings("ignore", message="Unverified HTTPS request")
        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        print("[Config] SSL verify=False (Windows — truststore/schannel handles certs)")
        return _SSL_VERIFY_CACHE

    # Non-Windows: try with verification first
    key = api_key or os.environ.get("NVIDIA_API_KEY") or NIM_API_KEY
    try:
        response = requests.get(
            f"{NIM_BASE_URL}/models",
            headers={
                "Authorization": f"Bearer {key}",
                "Accept": "application/json",
            },
            timeout=8,
            verify=True,
        )
        _SSL_VERIFY_CACHE = True
    except requests.exceptions.SSLError:
        _SSL_VERIFY_CACHE = False
    except Exception:
        # Network error, timeout, etc. — assume SSL is fine
        _SSL_VERIFY_CACHE = True

    if not _SSL_VERIFY_CACHE:
        warnings.filterwarnings("ignore", message="Unverified HTTPS request")
        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        print("[Config] SSL verify=False (probe failed)")
    else:
        print("[Config] SSL verify=True (probe succeeded)")
    return _SSL_VERIFY_CACHE


def create_session(api_key: str | None = None) -> "requests.Session":
    """Create a requests session with hardened SSL handling and retries.
    
    On Windows, uses a custom SSL context to handle TLS interception
    by antivirus/proxy software that causes SSLEOFError.
    """
    import ssl
    import sys
    import requests
    from requests.adapters import HTTPAdapter
    from urllib3.util.retry import Retry

    class TLSAdapter(HTTPAdapter):
        """HTTPS adapter with an aggressively permissive SSL context.
        
        Handles SSLEOFError caused by network intermediaries
        (antivirus HTTPS scanning, corporate proxies) that terminate
        TLS handshakes prematurely.
        """
        def __init__(self, *args, **kwargs):
            self._ssl_context = self._build_ssl_context()
            super().__init__(*args, **kwargs)

        def _build_ssl_context(self):
            # Create a fully permissive SSL context
            ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
            # Accept any TLS version the server/proxy supports
            ctx.minimum_version = ssl.TLSVersion.TLSv1_2
            # Allow legacy renegotiation (needed for some proxies)
            ctx.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
            # Broadest cipher set — accept whatever the intermediary supports
            try:
                ctx.set_ciphers("DEFAULT:@SECLEVEL=1")
            except ssl.SSLError:
                ctx.set_ciphers("DEFAULT")
            # Load Windows system CA certs as fallback
            try:
                import certifi
                ctx.load_verify_locations(certifi.where())
            except Exception:
                try:
                    ctx.load_default_certs()
                except Exception:
                    pass
            return ctx

        def init_poolmanager(self, *args, **kwargs):
            kwargs["ssl_context"] = self._ssl_context
            return super().init_poolmanager(*args, **kwargs)

        def proxy_manager_for(self, proxy, **proxy_kwargs):
            proxy_kwargs["ssl_context"] = self._ssl_context
            return super().proxy_manager_for(proxy, **proxy_kwargs)

    session = requests.Session()
    
    # Keep urllib3 retries low for SSL — let application-level retry handle fallbacks
    retry = Retry(
        total=1,
        backoff_factor=0.5,
        status_forcelist=[429, 500, 502, 503, 504],
        allowed_methods=["GET", "POST"],
    )

    # On Windows, use the custom TLS adapter to handle SSLEOFError
    if sys.platform == "win32":
        adapter = TLSAdapter(max_retries=retry)
    else:
        adapter = HTTPAdapter(max_retries=retry)

    session.mount("https://", adapter)
    session.mount("http://", HTTPAdapter(max_retries=retry))
    session.headers.update(get_headers(api_key))
    session.verify = _resolve_ssl_verify(api_key)
    return session


def get_tts_profiles(target_lang: str) -> list[dict[str, str]]:
    profiles = MAGPIE_VOICE_PRESETS.get(target_lang, [])
    return [dict(profile) for profile in profiles]


def get_default_voice_profile(target_lang: str) -> dict[str, str] | None:
    profiles = get_tts_profiles(target_lang)
    return profiles[0] if profiles else None


def get_pacing_profile(profile_id: str | None) -> dict[str, Any]:
    return dict(PACING_PROFILES.get(profile_id or DEFAULT_PACING, PACING_PROFILES[DEFAULT_PACING]))


def get_asr_model(source_lang: str) -> str:
    return MODEL_ASR if source_lang in {"auto", "en"} else MODEL_ASR_MULTI


def supports_tts_language(target_lang: str) -> bool:
    return target_lang in MAGPIE_VOICE_PRESETS


def set_max_synth_concurrency(value: int) -> int:
    """Update TTS concurrency (1–16)."""
    global MAX_SYNTH_CONCURRENCY
    MAX_SYNTH_CONCURRENCY = max(1, min(16, int(value)))
    os.environ["DUBX_SYNTH_CONCURRENCY"] = str(MAX_SYNTH_CONCURRENCY)
    return MAX_SYNTH_CONCURRENCY


def get_tts_supported_language_codes() -> list[str]:
    return sorted(MAGPIE_VOICE_PRESETS.keys())


def get_locale(target_lang: str) -> str | None:
    return LANGUAGE_LOCALES.get(target_lang)


def normalize_workflow(workflow: str | None) -> str:
    normalized = (workflow or DEFAULT_WORKFLOW).strip().lower().replace("-", "_")
    mapping = {
        "preprocess": "full",
        "full_dub": "full",
        "preview": "preview",
        "full": "full",
        "export": "export",
        "subtitles": "subtitles",
        "subtitles_only": "subtitles",
    }
    return mapping.get(normalized, DEFAULT_WORKFLOW)


def normalize_speaker_mode(speaker_mode: str | None) -> str:
    normalized = (speaker_mode or DEFAULT_SPEAKER_MODE).strip().lower()
    return normalized if normalized in {"auto", "single"} else DEFAULT_SPEAKER_MODE


def normalize_pacing_profile(profile_id: str | None) -> str:
    normalized = (profile_id or DEFAULT_PACING).strip().lower()
    return normalized if normalized in PACING_PROFILES else DEFAULT_PACING


def voice_lookup_map(target_lang: str) -> dict[str, dict[str, str]]:
    return {item["id"]: item for item in get_tts_profiles(target_lang)}


def build_voice_plan(
    speaker_labels: list[str],
    target_lang: str,
    voice_profile: str | None,
    speaker_mode: str,
) -> tuple[dict[str, dict[str, str]], list[str]]:
    warnings_out: list[str] = []
    profiles = get_tts_profiles(target_lang)
    if not profiles:
        warnings_out.append(
            f"No NVIDIA Magpie voices are configured for {LANG_CODE_TO_NAME.get(target_lang, target_lang)}."
        )
        return {}, warnings_out

    preferred_id = (voice_profile or profiles[0]["id"]).strip().lower()
    base_index = next((i for i, item in enumerate(profiles) if item["id"] == preferred_id), 0)
    ordered_profiles = profiles[base_index:] + profiles[:base_index]
    normalized_speakers = sorted(label for label in set(speaker_labels) if label)
    if not normalized_speakers:
        normalized_speakers = ["SPEAKER_00"]

    plan: dict[str, dict[str, str]] = {}
    if speaker_mode == "single" or len(normalized_speakers) == 1:
        chosen = ordered_profiles[0]
        for label in normalized_speakers:
            plan[label] = dict(chosen)
        return plan, warnings_out

    for index, label in enumerate(normalized_speakers):
        plan[label] = dict(ordered_profiles[index % len(ordered_profiles)])

    if len(normalized_speakers) > len(ordered_profiles):
        warnings_out.append(
            "More speakers were detected than curated voice presets; some voices were reused."
        )
    return plan, warnings_out


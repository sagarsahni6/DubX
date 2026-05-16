# DubX

AI-powered desktop video player with NVIDIA NIM dubbing (ASR, translation, Magpie TTS), preview workflows, and artifact caching.

## Requirements

- **Windows 10/11** (primary target)
- **Node.js 18+** and `npm install`
- **Python 3.11+**
- **FFmpeg** on PATH (or bundled under `resources/ffmpeg` for packaged builds)
- **NVIDIA NIM API key** (`nvapi-…`) from [build.nvidia.com](https://build.nvidia.com)

## Quick start

```bash
npm install
cd python-sidecar && pip install -r requirements.txt && cd ..
npm start
```

Manual sidecar (debug):

```bash
npm run sidecar
```

Copy `.env.example` to `.env` and set `NVIDIA_API_KEY` if you run the sidecar standalone.

### Optional: speaker diarization

```bash
pip install -r python-sidecar/requirements-optional.txt
```

Set `HF_TOKEN` in Settings or `.env`.

## Features

- Custom `dubx-media://` playback for local paths with special characters
- Studio workflows: **Preview → Full Dub → Export → Subtitles**
- Artifact cache and job history (SQLite)
- **Job queue** (one active dub; additional jobs wait in queue)
- **Playlist** with folder import and batch dub queue
- Real **dependency checks** via `/health`
- Progress events forwarded to the UI (`dub-progress`)
- TTS languages clearly marked (Magpie-supported targets only for dubbing)

### Magpie TTS target languages

`en`, `es`, `fr`, `de`, `zh`, `it`, `vi`, `hi`, `ja` — other languages support **subtitles** workflow only.

## Scripts

| Command | Description |
|---------|-------------|
| `npm start` | Launch Electron + Python sidecar |
| `npm run dev` | Start with DevTools |
| `npm run sidecar` | Python API on port 7432 |
| `npm run build` | Windows NSIS installer |
| `npm test` | Python health tests |
| `npm run icons` | Generate `assets/icon.png` (requires `sharp`) |

## Logs

Electron logs: `%APPDATA%/DubX/logs/dubx-YYYY-MM-DD.log`

## Packaging notes

- `electron-builder` copies `python-sidecar/` into resources.
- For production, embed Python under `resources/python-sidecar/python/` or ensure system Python 3.11+ is installed.
- Optional: place FFmpeg in `resources/ffmpeg/bin/`.

## API (sidecar)

- `GET /health` — dependency diagnostics
- `POST /dub`, `/dub/preview` — start jobs (queued)
- `GET /dub/status/{id}`, `GET /dub/stream/{id}` (SSE)
- `GET /dub/queue` — queue snapshot
- `POST /config` — concurrency & HF token

## License

Private / project use — add your license as needed.

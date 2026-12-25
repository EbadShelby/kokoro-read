<p align="center">
  <img src="public/logo.svg" alt="Kokoro Read logo" width="64" height="64" />
</p>

<h1 align="center">Kokoro Read</h1>

<p align="center">
  A Google Reading Mode–inspired, distraction-free local TTS reader powered by <a href="https://github.com/remsky/Kokoro-FastAPI">Kokoro-FastAPI</a>.
</p>

Paste text/Markdown or drop `.txt`, `.md`, `.epub`, or `.pdf` files and start listening right away with live, zero-drift cumulative word highlighting.

## Preview

| Reading Mode | Quick Paste & Library |
| :---: | :---: |
| ![Kokoro Read — Reading Mode](docs/preview-reader.jpg) | ![Kokoro Read — Home & Library](docs/preview-home.jpg) |

## Features

- **Instant Paste & File Upload:** Paste plain text or Markdown (`Ctrl+V` anywhere), drop `.txt`, `.md`, `.epub` (with chapter navigation & auto-advance), or `.pdf` files, and jump straight into the next chapter with **1-click Paste next chapter**.
- **Google Reading Mode UX:** Clean top read-time pill, chapter progress hairline, soft bottom vignette fade, smart auto-scroll with manual-scroll pause, and `⚙` / `Tt` popovers.
- **Zero-Drift Word Sync:** Splits text into 1–2 sentence rolling chunks, prefetches 3 chunks ahead via dual `<audio>` elements, and runs a per-chunk monotonic sequence aligner so Kokoro normalizations (`"Chapter 1"`, `"jet-black"`, `"$4.50"`, quotes) never desync highlights.
- **Voices, Blending & Previews:** Loads all voices from Kokoro-FastAPI (clean English names by default, optional voice IDs/grades and other languages in Settings), 1-click voice previews, **2-voice Kokoro blending**, and instant pitch-preserving speed control (`0.7×`–`2.0×`).
- **12 Themes & 10 Reading Fonts:** Warm, Black, Sepia, Light, Catppuccin (*Mocha*, *Macchiato*, *Frappé*, *Latte*), Dracula, Nord, and Gruvbox (*Dark*, *Light*), paired with 10 curated reading fonts (*Inter, Lexend, Atkinson Hyperlegible, Source Sans, Literata, Lora, Merriweather, Newsreader, EB Garamond, JetBrains Mono*) and `Compact / Normal / Relaxed` spacing + `Narrow / Comfortable / Wide` page widths.
- **Offline Audio Cache & MP3 Export:** Persistent 150 MB LRU audio cache in `IndexedDB` for instant resume/replay, plus 1-click **Download MP3** (with optional `.srt` or `.vtt` captions).
- **Local Library & Editor:** Stores up to 200 recent reads with automatic deduplication, searchable library modal, and an inline chapter editor/cleaner.
- **OS Media Controls:** Integrates with the browser `Media Session API` (MPRIS on Linux, media keys on macOS/Windows) to play, pause, and skip sentences from anywhere.

## Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Docker](https://docs.docker.com/get-docker/) (for running `Kokoro-FastAPI`)

## Quick Start

### 1. Start Kokoro-FastAPI (CPU default)

```bash
docker compose up -d
```

> Kokoro takes ~5–15 seconds on its very first boot to load the model.

### 2. Install & Run Kokoro Read

```bash
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

### Production Mode (Single Process)

```bash
npm run build
npm start
```

Serves both the API and built UI at **http://localhost:3001**.

## Optional GPU Setup

Once your host GPU is ready for Docker, stop the CPU container and start the GPU profile:

```bash
docker compose down
docker compose --profile gpu up -d kokoro-tts-gpu
```

- **Windows (NVIDIA):** Works out of the box with NVIDIA drivers + Docker Desktop (WSL 2 backend).
- **Linux (NVIDIA):** Install `nvidia-container-toolkit`, then run `sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker`. *(On Fedora with SELinux enforcing, also run `sudo setsebool -P container_use_devices on` if device access is blocked.)*
- **macOS (Apple Silicon):** Docker cannot pass Metal/MPS to Linux containers; use the CPU container or run `Kokoro-FastAPI` natively (`./start-gpu_mac.sh`) and keep `http://localhost:8880` in Settings.

## Keyboard Shortcuts (Reader)

- `Space` — Play / Pause
- `←` / `→` — Previous / Next sentence
- `[` / `]` — Decrease / Increase reading speed
- `Click any word` — Jump immediately to that word
- `Esc` — Close open popover or modal

## Development & Tests

```bash
npm run typecheck   # Type-check client and server
npm test            # Run Vitest unit test suite
npm run build       # Build web SPA and Node server
```

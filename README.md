# Kokoro Read

A Google Reading Mode–inspired, distraction-free local TTS reader powered by [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI).

Paste text/Markdown or drop `.txt`, `.md`, `.epub`, or `.pdf` files and start listening within milliseconds with live, zero-drift cumulative word highlighting.

## Features

- **Instant Paste & File Upload:** Paste text/Markdown (`Ctrl+V` anywhere) or drag-and-drop `.txt`, `.md`, `.epub` (with chapter selector), and `.pdf`.
- **Google Reading Mode UX:** Warm dark theme, live remaining-read-time pill, cumulative blue word-by-word highlighting, soft bottom fade, smart auto-scroll with manual-scroll pause, and `⚙` / `Tt` popovers.
- **Zero-Drift Word Alignment:** Splits text into 1–2 sentence rolling chunks, prefetches 3 chunks ahead with dual `<audio>` elements, and runs a per-chunk monotonic sequence aligner so Kokoro normalizations (`"Chapter 1"`, `"jet-black"`, `"$4.50"`, quotes) never desync highlights.
- **Kokoro Voice Blending & Instant Speed:** Blend two Kokoro voices (e.g. `af_heart(7)+af_bella(3)`) and tweak reading speed (`0.7×`–`2.0×`) mid-sentence with pitch preservation.
- **Local Library Persistence:** Saves your recent reads and exact word position in `IndexedDB`.

## Quick Start

### 1. Start Kokoro-FastAPI (CPU default)

```bash
docker compose up -d
```

*(For NVIDIA GPU once `nvidia-container-toolkit` is configured: `docker compose down && docker compose --profile gpu up -d kokoro-tts-gpu`)*

### 2. Run Kokoro Read

```bash
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

### Production Build

```bash
npm run build
npm start
```

## Keyboard Shortcuts (Reader)

- `Space` — Play / Pause
- `←` / `→` — Previous / Next sentence
- `[` / `]` — Decrease / Increase reading speed
- `Click any word` — Jump immediately to that word
- `Esc` — Close open popover

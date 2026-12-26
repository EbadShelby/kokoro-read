<p align="center">
  <img src="public/logo.svg" alt="Kokoro Read logo" width="64" height="64" />
</p>

<h1 align="center">Kokoro Read</h1>

<p align="center">
  A local TTS reader inspired by Google Reading Mode and ElevenReader, powered by <a href="https://github.com/remsky/Kokoro-FastAPI">Kokoro-FastAPI</a>.
</p>

Paste text or Markdown, or drop `.txt`, `.md`, `.epub`, and `.pdf` files to start listening right away with live word highlighting.

## Preview

### Home
![Kokoro Read Home](docs/preview-home.jpg)

### Reading Mode
![Kokoro Read Reading Mode](docs/preview-reader.jpg)

## Features

- **Quick Paste & Uploads:** Paste plain text or Markdown (`Ctrl+V` anywhere), upload `.txt`, `.md`, `.epub` (with chapter switching and auto-advance), or `.pdf` files, and jump straight into your next read in one click with **Paste new text**.
- **Distraction-Free Reader:** Clean reading canvas with a live remaining read-time pill, reading progress bar, bottom text fade, smart auto-scroll that pauses when you scroll manually, and compact `⚙` / `Tt` popovers.
- **Word-Level Sync:** Splits text into short sentence chunks, prefetches 3 chunks ahead, and aligns Kokoro word timestamps back to the original formatted text so numbers, quotes, and hyphenated words stay in sync.
- **Voices, Blending & Pronunciation Rules:** Loads all voices from Kokoro-FastAPI (minimal English names by default, with optional IDs/grades and other languages in Settings), 1-click voice previews, 2-voice Kokoro blending, custom pronunciation rules (audio only or screen + audio), and instant speed control (`0.7x` to `2.0x`).
- **12 Themes & 10 Reading Fonts:** Warm, Black, Sepia, Light, Catppuccin (*Mocha*, *Macchiato*, *Frappé*, *Latte*), Dracula, Nord, and Gruvbox (*Dark*, *Light*), plus 10 reading fonts (*Inter, Lexend, Atkinson Hyperlegible, Source Sans, Literata, Lora, Merriweather, Newsreader, EB Garamond, JetBrains Mono*) with `Compact / Normal / Relaxed` spacing and `Narrow / Comfortable / Wide` page widths.
- **Audio Cache & MP3 Export:** Saves synthesized audio in a 150 MB `IndexedDB` LRU cache for instant resume and replay, and exports any read as an `.mp3` with optional `.srt` or `.vtt` subtitles.
- **Local Library & Editor:** Keeps up to 200 recent reads locally with automatic deduplication, a searchable library modal, and a built-in text editor/cleaner.
- **OS Media Controls:** Works with hardware media keys and Linux MPRIS via the browser `Media Session API`.

## Prerequisites

- [Node.js](https://nodejs.org/) 20+
- [Docker](https://docs.docker.com/get-docker/) (for running `Kokoro-FastAPI`)

## Quick Start

### 1. Start Kokoro-FastAPI (CPU default)

```bash
docker compose up -d
```

> Kokoro takes about 5 to 15 seconds on its first boot to load the model.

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

### Android (Termux)

Want to run Kokoro Read locally on an Android phone without a PC or Docker? See the community [Termux setup guide](docs/termux.md) (contributed by [@bi4key](https://github.com/bi4key)).

## Optional GPU Setup

Once Docker has GPU access on your machine, stop the CPU container and start the GPU profile:

```bash
docker compose down
docker compose --profile gpu up -d kokoro-tts-gpu
```

- **Windows (NVIDIA):** Works out of the box with NVIDIA drivers and Docker Desktop (WSL 2 backend).
- **Linux (NVIDIA):** Install `nvidia-container-toolkit`, then run `sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker`. *(On Fedora with SELinux enforcing, also run `sudo setsebool -P container_use_devices on` if GPU access is blocked.)*
- **macOS (Apple Silicon):** Docker cannot pass Metal/MPS to Linux containers. Use the CPU container, or run `Kokoro-FastAPI` natively (`./start-gpu_mac.sh`) and keep `http://localhost:8880` in Settings.

## Keyboard Shortcuts (Reader)

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `←` / `→` | Previous / Next sentence |
| `[` / `]` | Decrease / Increase reading speed |
| Click any word | Jump to that word |
| `Esc` | Close open popover or modal |

## Development & Tests

```bash
npm run typecheck   # Type-check client and server
npm test            # Run Vitest unit test suite
npm run build       # Build web SPA and Node server
```

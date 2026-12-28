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
- **Distraction-Free Reader:** Clean reading canvas with a live remaining read-time pill, reading progress bar, bottom text fade, smart auto-scroll that pauses when you scroll manually, immersive full-screen toggle, bookmarks with quick jump, screen wake lock while playing, a flexible sleep timer (`15m`, `30m`, `1h`, `±10m` custom adjustment, or end of chapter), compact mobile layout with bottom sheets, and `Add to Home screen` full-screen support.
- **Word-Level Sync:** Splits text into short sentence chunks, prefetches sequentially for smooth CPU and mobile playback, automatically ignores decorative symbols (`===`, `---`, `***`, box borders, and stray symbols) while preserving math and currency, and aligns Kokoro word timestamps back to the original formatted text so numbers, quotes, and hyphenated words stay in sync.
- **Voices, Blending & Pronunciation Rules:** Loads all voices from Kokoro-FastAPI (minimal English names by default, with optional IDs/grades and other languages in Settings), 1-click voice previews, 2-voice Kokoro blending, custom pronunciation rules with JSON import/export (audio only or screen + audio), and instant speed control (`0.7x` to `2.0x`).
- **12 Themes & 10 Reading Fonts:** Warm, Black, Sepia, Light, Catppuccin (*Mocha*, *Macchiato*, *Frappé*, *Latte*), Dracula, Nord, and Gruvbox (*Dark*, *Light*), plus 10 reading fonts (*Inter, Lexend, Atkinson Hyperlegible, Source Sans, Literata, Lora, Merriweather, Newsreader, EB Garamond, JetBrains Mono*) with `Compact / Normal / Relaxed` spacing and `Narrow / Comfortable / Wide` page widths.
- **Audio Cache & Batch MP3 Export:** Saves synthesized audio in a 150 MB `IndexedDB` LRU cache for instant resume and replay, and exports a single chapter or a multi-chapter range as one combined `.mp3` or a `.zip` bundle with optional `.srt` or `.vtt` subtitles.
- **Cross-Device Sync & Local Library:** Persists your library, reading progress, bookmarks, preferences, and pronunciation rules on the local server (via a Docker volume) so your laptop and phone stay automatically in sync, alongside a searchable library modal and built-in text editor/cleaner.
- **OS Media Controls:** Works with hardware media keys and Linux MPRIS via the browser `Media Session API`.

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/)
- [Node.js](https://nodejs.org/) 20+ *(only needed for local development without Docker)*

## Quick Start

### Option 1: One-Command Docker (Recommended)

Starts both `Kokoro-FastAPI` (CPU) and **Kokoro Read** together without needing Node.js installed:

```bash
docker compose up -d
```

Open **http://localhost:3001** in your browser. *(Kokoro takes about 5 to 15 seconds on its first boot to load the model.)*

### Option 2: Local Development (Node.js 20+)

```bash
docker compose up -d kokoro-tts
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

## Managing the App

Run these commands from the `kokoro-read` folder:

| Action | Command |
| :--- | :--- |
| Start (CPU default) | `docker compose up -d` |
| Restart | `docker compose restart` |
| Stop | `docker compose down` |
| Stop (GPU profile) | `docker compose --profile gpu down` |
| Update & rebuild after `git pull` | `docker compose up -d --build` |
| Switch from GPU back to CPU | `docker compose --profile gpu down && docker compose up -d` |
| View live logs | `docker compose logs -f` |

*(Your synced library, progress, bookmarks, and settings are stored in the `kokoro-read-data` Docker volume, so stopping, restarting, or rebuilding won't erase them. Only add `-v` to `docker compose down` if you intentionally want to wipe all saved server data.)*

## Using on Your Phone

- **Home Wi-Fi (Fastest & easiest):** Start Kokoro Read on your PC or laptop with `docker compose up -d`, then open `http://<your-computer-ip>:3001` in your phone's browser. Works on both Android and iOS with zero phone storage or heavy battery drain. *(Tip: Remember to run `docker compose down` if you switch to public Wi-Fi.)*
- **Anywhere with Tailscale (Free private HTTPS):** Install [Tailscale](https://tailscale.com/) on your computer and phone, then run `sudo tailscale serve --bg 3001` on your host machine to get a private `https://` URL that works over mobile data. Using HTTPS also enables **Screen Wake Lock** and lets you tap **Add to Home screen** in your mobile browser to launch Kokoro Read full-screen like a native app.
- **Standalone on Android (Termux):** Want to run everything directly on a 64-bit (`arm64-v8a`) Android phone without a PC or Docker? See the community [Termux setup guide](docs/termux.md) (contributed by [@bi4key](https://github.com/bi4key)).

## GPU Acceleration

Have an NVIDIA GPU or Apple Silicon Mac? GPU acceleration makes synthesis, paragraph seeking, and batch MP3 exports dramatically faster. Once Docker has GPU access on your machine, switch from the CPU container to the GPU profile:

```bash
docker compose down
docker compose --profile gpu up -d --no-deps kokoro-tts-gpu kokoro-read
```

- **Windows (NVIDIA):** Works out of the box with NVIDIA drivers and Docker Desktop (WSL 2 backend).
- **Linux (NVIDIA):** Install `nvidia-container-toolkit`, then run `sudo nvidia-ctk runtime configure --runtime=docker && sudo systemctl restart docker`. *(On Fedora with SELinux enforcing, also run `sudo setsebool -P container_use_devices on` if GPU access is blocked.)*
- **macOS (Apple Silicon):** Docker cannot pass Metal/MPS to Linux containers. Use the CPU container, or run `Kokoro-FastAPI` natively (`./start-gpu_mac.sh`) and keep `http://localhost:8880` in Settings.

*(Laptop tip: run `docker compose --profile gpu down` when finished reading on battery so your dedicated GPU can go back to sleep.)*

## Keyboard Shortcuts (Reader)

| Shortcut | Action |
| :--- | :--- |
| `Space` | Play / Pause |
| `←` / `→` | Previous / Next sentence |
| `[` / `]` | Decrease / Increase reading speed |
| `B` | Save bookmark at current position |
| `F` | Toggle immersive full-screen reading |
| Click any word | Jump to that word |
| `Esc` | Close open popover, modal, or immersive mode |

## Development & Tests

```bash
npm run typecheck   # Type-check client and server
npm test            # Run Vitest unit test suite
npm run build       # Build web SPA and Node server
```

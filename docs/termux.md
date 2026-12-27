# Running Kokoro Read on Android (Termux)

You can run both `Kokoro-FastAPI` and **Kokoro Read** completely locally on Android using [Termux](https://f-droid.org/packages/com.termux/) (no PC or Docker required).

*Based on the community setup script contributed by [@bi4key](https://github.com/bi4key) in [#1](https://github.com/EbadShelby/kokoro-read/issues/1).*

## Before You Start

1. **Requires 64-bit Android (`arm64-v8a` / `aarch64`):** `Kokoro-FastAPI` and its Python dependencies (`espeakng-loader`, PyTorch) do not provide 32-bit ARM (`armv7l`) wheels. Make sure you install the **`arm64-v8a`** (or universal) Termux APK. You can verify in Termux by running `uname -m` (it should print `aarch64`). *(If your phone is 32-bit, or you want faster TTS without battery drain, run Kokoro Read via Docker on a PC/laptop instead and open it from your phone browser over Wi-Fi or Tailscale.)*
2. Install **Termux** from [F-Droid](https://f-droid.org/packages/com.termux/) (avoid the outdated Play Store version).
3. In Android Settings, set **Battery optimization** for Termux to **Unrestricted** so Android does not kill the background TTS server.
4. Make sure you have ~6 to 7 GB of free storage (Debian + PyTorch + Kokoro model take around 6 GB total) and a stable connection. First-time setup takes about 10 to 15 minutes depending on your phone and internet speed.

## 1. Install

Open Termux and paste the full script below:

```bash
cat > ~/install-kokoro.sh <<'OUTER'
#!/data/data/com.termux/files/usr/bin/bash
set -e

echo "== 1/5 Termux packages =="
pkg upgrade -y -o Dpkg::Options::="--force-confold"
pkg install -y proot-distro git nodejs

echo "== 2/5 Debian container =="
proot-distro login debian -- true 2>/dev/null || proot-distro install debian

echo "== 3/5 Debian setup script =="
cat > ~/kokoro-setup-debian.sh <<'INNER'
#!/bin/bash
set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y git curl ca-certificates python3 python3-venv python3-pip espeak-ng build-essential
pip install uv --break-system-packages
cd /root
[ -d Kokoro-FastAPI ] || git clone https://github.com/remsky/Kokoro-FastAPI.git
cd Kokoro-FastAPI
export UV_LINK_MODE=copy
[ -d .venv ] || uv venv
. .venv/bin/activate
uv pip install -e ".[cpu]"
python docker/scripts/download_model.py --output api/src/models/v1_0 || true
cat > /root/run-kokoro.sh <<'EOF2'
#!/bin/bash
cd /root/Kokoro-FastAPI
. .venv/bin/activate
export USE_GPU=false
export PYTHONPATH=$PWD:$PWD/api
export MODEL_DIR=src/models
export VOICES_DIR=src/voices/v1_0
export WEB_PLAYER_PATH=$PWD/web
exec uvicorn api.src.main:app --host 0.0.0.0 --port 8880
EOF2
chmod +x /root/run-kokoro.sh
INNER

echo "== 4/5 Installing Kokoro-FastAPI in Debian (large download) =="
proot-distro login debian --bind ~/kokoro-setup-debian.sh:/root/setup.sh -- bash /root/setup.sh

echo "== 5/5 Kokoro Read =="
cd ~
[ -d kokoro-read ] || git clone https://github.com/EbadShelby/kokoro-read.git
cd kokoro-read
npm install
npm run build

cat > ~/start-kokoro.sh <<'EOF3'
#!/data/data/com.termux/files/usr/bin/bash
termux-wake-lock
echo "Starting Kokoro server (log: ~/kokoro.log)..."
proot-distro login debian -- /root/run-kokoro.sh > ~/kokoro.log 2>&1 &
KOKORO_PID=$!

cleanup() {
  echo "Stopping Kokoro server..."
  kill "$KOKORO_PID" 2>/dev/null || true
  termux-wake-unlock 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Waiting 5s for Kokoro to start..."
sleep 5
cd ~/kokoro-read
echo "Open http://localhost:3001 in your browser"
npm start
EOF3
chmod +x ~/start-kokoro.sh
echo "DONE. Start everything with: ~/start-kokoro.sh"
OUTER
bash ~/install-kokoro.sh
```

## 2. Run

Whenever you want to use Kokoro Read on your phone, open Termux and run:

```bash
~/start-kokoro.sh
```

Then open **http://localhost:3001** in your mobile browser.

*(Tip: Tap the **Install app** button in the top-right header to add Kokoro Read to your Android home screen and launch it full-screen without browser bars.)*

Press `Ctrl+C` in Termux when you are done to cleanly stop both Kokoro Read and the background Kokoro server.

## Updating Later

To pull the latest Kokoro Read updates:

```bash
cd ~/kokoro-read
git pull
npm install
npm run build
```

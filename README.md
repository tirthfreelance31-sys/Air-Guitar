# Air Harp

Playable browser-based air harp built with plain HTML, CSS, and native JavaScript ES modules — no backend, no build step, and all local paths are relative so it works directly on **GitHub Pages** (including project subpaths).

## Features

- **Real-time 2-hand tracking** (`@mediapipe/tasks-vision@0.10.35`, pinned ESM, WASM, and `hand_landmarker.task` float16 v1) with `GPU` → `CPU` delegate fallback and monotonic video timestamps.
- **Full-screen mirrored stage** (`object-fit: cover`), slightly dimmed and desaturated, with exact viewport-independent landmark alignment across any resize, zoom, or DPR.
- **Jitter-free tracking**: One Euro Filter in normalized mirrored video space paired with persistent nearest-centroid 2-hand slots.
- **Pinch-to-create E-major strings**: Pinch **thumb + index on both hands** (scale-invariant hysteresis: engage `≤ 0.34`, release `≥ 0.48`) to stretch a live glowing string. Release to fix up to **10 strings**:
  - Longest → **C#5** (violet) · Shortest → **E6** (cyan)
  - Scale: `C#5, D#5, E5, F#5, G#5, A5, B5, C#6, D#6, E6`
  - Round glowing ends and upright **serif italic** note labels (`Cormorant Garamond`, Georgia fallback)
  - Top-left HUD displays the active/latest note (e.g. `D#6 string`)
- **Swept plucking & Web Audio synthesis**: Swipe **any fingertip** across a fixed string (segment-segment intersection between frames catches fast swipes, `160ms` cooldown per string, `220ms` post-placement grace):
  - Bright, bell-like **Karplus-Strong** tone with fractional-delay tuning, velocity-mapped brightness/loudness, pluck-position comb coloring, and subtle `2×`/`3×` bell overtones
  - Light stereo convolution reverb and gentle master limiter
  - `AudioContext` unlocks synchronously on the **Start** click
- **Luminous visual polish (30–60+ fps)**:
  - Soft balanced additive glow
  - Colored fading fingertip trails
  - Damped multi-harmonic standing-wave string vibration and flash
  - Thin expanding ripple ring and tiny glowing sparks at each pluck (capped pools, no `shadowBlur` inside particle loops)
- **Clear error states**: Actionable messages when camera access is blocked, missing, busy, opened over an insecure origin, or if the CDN fails to load.

## Controls

| Action | Control |
| --- | --- |
| Start camera & unlock audio | Click **Start** |
| Stretch a new string | Pinch thumb + index on **both hands** |
| Fix string in place | Release either or both pinches |
| Pluck a string | Swipe any fingertip across a fixed string (faster = louder) |
| Undo last placed string | Press **`U`** |
| Clear all strings | Press **`C`** |
| Stop camera | Click **Stop** |

## Run Locally

Webcams require `http://localhost` or `https://` (not `file://`). From this folder:

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>, click **Start**, and allow camera access.

## Deploy to GitHub Pages

1. Push this repository to GitHub on the `main` branch.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
4. Open `https://<your-username>.github.io/<repo-name>/`.

All local assets use relative paths (`./styles.css`, `./js/app.js`, etc.) and `.nojekyll` is included so GitHub Pages serves everything cleanly.

## Project Structure

```text
air-harp/
├── index.html          # Page shell, video/canvas stage, HUD, Start & error cards
├── styles.css          # Full-viewport dark stage, webcam filter, typography & HUD
├── .nojekyll           # Bypass Jekyll on GitHub Pages
├── .gitignore
├── README.md
└── js/
    ├── config.js       # Pinned MediaPipe version/URLs, colors, smoothing constants
    ├── coords.js       # Pure object-fit: cover & horizontal mirror projection
    ├── smoothing.js    # One Euro Filter, persistent 2-hand slots, pinch hysteresis
    ├── strings.js      # E-major scale, cyan→violet ramp, 10-string state & vibration
    ├── pluck.js        # Swept segment-segment crossing detector & cooldown
    ├── audio.js        # Karplus-Strong Web Audio synth + stereo reverb
    ├── effects.js      # Fading fingertip trails, ripple rings & spark pool
    ├── renderer.js     # HiDPI Canvas 2D renderer
    ├── camera.js       # Webcam acquisition & user-friendly error classification
    ├── handTracker.js  # Pinned MediaPipe HandLandmarker wrapper (GPU → CPU fallback)
    └── app.js          # App controller, audio unlock, frame loop, C/U shortcuts
```

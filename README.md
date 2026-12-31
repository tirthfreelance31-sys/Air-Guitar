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
- **Learn the song mode** (keeps Free play completely unchanged):
  - **Setup:** Shows dotted ghost strings one at a time — Left (top → bottom): `E6, D#6, C#6, A5`; Right (top → bottom): `E5, D#5, C#5, G#5`. Pinch and pull near the target to snap it to its exact position and note, or click **Set up for me**.
  - **Learn:** Glows the next string, displays **Left hand** or **Right hand**, and waits for the correct pluck. Wrong strings still sound without advancing.
  - **Play:** Timed at **1.35 s** per note (`E6 E6 E6 E5, D#6 D#6 D#6 D#5, C#6 C#6 C#6 C#5, A5 A5 G#5`) with a glowing light traveling to each string as a timing cue, then a score card and **Replay**.
  - Includes **Skip**, **Restart**, and a separate song data file (`js/songs.js`) so you can easily add more songs.
- **Clear error states**: Actionable messages when camera access is blocked, missing, busy, opened over an insecure origin, or if the CDN fails to load.

## Controls

| Action | Control |
| --- | --- |
| Start Free play & unlock audio | Click **Start** |
| Start Learn the song | Click **Learn the song** |
| Stretch a new string (Free play / Setup) | Pinch thumb + index on **both hands** |
| Fix / snap string | Release either or both pinches |
| Pluck a string | Swipe any fingertip across a fixed string (faster = louder) |
| Undo last placed string (Free play) | Press **`U`** |
| Clear all strings (Free play) | Press **`C`** |
| Auto-place all target strings (Setup) | Click **Set up for me** |
| Skip step / Restart phase (Learn) | Click **Skip** / **Restart** |
| Stop camera | Click **Stop** |

## Run Locally

Webcams require `http://localhost` or `https://` (not `file://`). From this folder:

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>, click **Start** or **Learn the song**, and allow camera access.

## Adding More Songs

Open `js/songs.js` and append a new object to `SONGS` with an `id`, `title`, `beatMs` (time between notes in ms), and `notes` array (e.g. `["E6", "D#6", "C#6", ...]`). The `hand` cue is inferred automatically from `layout`.

## Deploy to GitHub Pages

1. Push this repository to GitHub on the `main` branch.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select **`main`** and **`/ (root)`**, and click **Save**.
4. Open `https://<your-username>.github.io/<repo-name>/`.

All local assets use relative paths (`./styles.css`, `./js/app.js`, etc.) and `.nojekyll` is included so GitHub Pages serves everything cleanly.

## Project Structure

```text
air-harp/
├── index.html          # Page shell, video/canvas stage, HUD, Learn UI, Score & error cards
├── styles.css          # Full-viewport dark stage, webcam filter, large Learn banner & HUD
├── .nojekyll           # Bypass Jekyll on GitHub Pages
├── .gitignore
├── README.md
└── js/
    ├── config.js       # Pinned MediaPipe version/URLs, colors, smoothing constants
    ├── coords.js       # Pure object-fit: cover, mirror & inverse projection
    ├── smoothing.js    # One Euro Filter, persistent 2-hand slots, pinch hysteresis
    ├── strings.js      # E-major scale, cyan→violet ramp, 10-string state & vibration
    ├── songs.js        # Song definitions & default 8-string Left/Right layout
    ├── learnMode.js    # Setup, Learn, Play, traveling light cues & scoring state machine
    ├── pluck.js        # Swept segment-segment crossing detector & cooldown
    ├── audio.js        # Karplus-Strong Web Audio synth + stereo reverb
    ├── effects.js      # Fading fingertip trails, ripple rings & spark pool
    ├── renderer.js     # HiDPI Canvas 2D renderer (strings, ghosts, lights, FX)
    ├── camera.js       # Webcam acquisition & user-friendly error classification
    ├── handTracker.js  # Pinned MediaPipe HandLandmarker wrapper (GPU → CPU fallback)
    └── app.js          # App controller, mode toggle, audio unlock, frame loop
```

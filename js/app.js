/**
 * Air Harp controller (Stages 1–4):
 * - Full-screen mirrored webcam, dimmed & desaturated, with smoothed glowing fingertip dots & fading trails.
 * - Pinch both hands (thumb + index) with hysteresis to stretch a glowing E-major string
 *   (longest = C#5 violet, shortest = E6 cyan). Release to fix up to 10 strings.
 * - Swipe any fingertip across a fixed string to pluck it (swept segment test + cooldown),
 *   playing a bright Karplus-Strong Web Audio tone with reverb, damped wave flash, ripple ring & sparks.
 * - Keys: C clears all strings, U undoes the last fixed string.
 */
import { MEDIAPIPE_CONFIG, RENDER_CONFIG } from "./config.js";
import { startWebcam, stopWebcam, UserFacingError } from "./camera.js";
import { HandTracker } from "./handTracker.js";
import { HandTrackManager } from "./smoothing.js";
import { FingertipRenderer } from "./renderer.js";
import { MAX_STRINGS, StringManager } from "./strings.js";
import { PluckDetector } from "./pluck.js";
import { HarpAudioEngine } from "./audio.js";
import { EffectsManager } from "./effects.js";

const stageEl = document.getElementById("stage");
const videoEl = document.getElementById("webcam");
const canvasEl = document.getElementById("overlay");
const hudEl = document.getElementById("hud");
const noteStatusEl = document.getElementById("note-status");
const stringCountEl = document.getElementById("string-count");
const handStatusEl = document.getElementById("hand-status");
const keyHintEl = document.getElementById("key-hint");
const stopBtn = document.getElementById("stop-btn");
const promptLayerEl = document.getElementById("prompt-layer");
const startPanelEl = document.getElementById("start-panel");
const startBtn = document.getElementById("start-btn");
const loadingStatusEl = document.getElementById("loading-status");
const errorPanelEl = document.getElementById("error-panel");
const errorTitleEl = document.getElementById("error-title");
const errorMessageEl = document.getElementById("error-message");
const errorTipsEl = document.getElementById("error-tips");
const retryBtn = document.getElementById("retry-btn");

const renderer = new FingertipRenderer(canvasEl);
const tracker = new HandTracker();
const trackManager = new HandTrackManager(MEDIAPIPE_CONFIG.numHands);
const stringManager = new StringManager(MAX_STRINGS);
const pluckDetector = new PluckDetector();
const audioEngine = new HarpAudioEngine();
const effects = new EffectsManager();

let mediaStream = null;
let rafId = null;
let lastVideoTime = -1;
let lastFrameMs = 0;
let lastReportedHandCount = -1;
let lastReportedStringCount = -1;
let lastReportedNote = undefined;
let isRunning = false;

function setUiState(state, message = "") {
  stageEl.dataset.state = state;

  if (state === "idle") {
    promptLayerEl.hidden = false;
    startPanelEl.hidden = false;
    errorPanelEl.hidden = true;
    hudEl.hidden = true;
    keyHintEl.hidden = true;
    startBtn.disabled = false;
    retryBtn.disabled = false;
    loadingStatusEl.hidden = true;
    loadingStatusEl.textContent = "";
    return;
  }

  if (state === "starting") {
    promptLayerEl.hidden = false;
    startPanelEl.hidden = false;
    errorPanelEl.hidden = true;
    hudEl.hidden = true;
    keyHintEl.hidden = true;
    startBtn.disabled = true;
    retryBtn.disabled = true;
    loadingStatusEl.hidden = !message;
    loadingStatusEl.textContent = message;
    return;
  }

  if (state === "running") {
    promptLayerEl.hidden = true;
    hudEl.hidden = false;
    keyHintEl.hidden = false;
    startBtn.disabled = false;
    retryBtn.disabled = false;
    loadingStatusEl.hidden = true;
    return;
  }

  if (state === "error") {
    promptLayerEl.hidden = false;
    startPanelEl.hidden = true;
    errorPanelEl.hidden = false;
    hudEl.hidden = true;
    keyHintEl.hidden = true;
    startBtn.disabled = false;
    retryBtn.disabled = false;
    loadingStatusEl.hidden = true;
  }
}

function showError(err) {
  const displayError =
    err instanceof UserFacingError
      ? err
      : new UserFacingError(
          "Something went wrong",
          err?.message || "Could not start fingertip tracking.",
          ["Check your camera permissions and internet connection, then click Try Again."],
          err,
        );

  errorTitleEl.textContent = displayError.title;
  errorMessageEl.textContent = displayError.message;
  errorTipsEl.replaceChildren();
  for (const tip of displayError.tips) {
    const li = document.createElement("li");
    li.textContent = tip;
    errorTipsEl.appendChild(li);
  }

  setUiState("error");
}

function updateHudStatus(handCount) {
  if (handCount !== lastReportedHandCount) {
    lastReportedHandCount = handCount;
    handStatusEl.textContent = `${handCount} / ${MEDIAPIPE_CONFIG.numHands} hands`;
  }

  const sCount = stringManager.count;
  if (sCount !== lastReportedStringCount) {
    lastReportedStringCount = sCount;
    stringCountEl.textContent =
      sCount >= MAX_STRINGS ? `${sCount} / ${MAX_STRINGS} max` : `${sCount} / ${MAX_STRINGS} strings`;
  }

  const latestNote = stringManager.getLatestNote();
  if (latestNote !== lastReportedNote) {
    lastReportedNote = latestNote;
    if (latestNote) {
      noteStatusEl.textContent = `${latestNote} string`;
      noteStatusEl.classList.add("hud-brand--note");
    } else {
      noteStatusEl.textContent = "Air Harp";
      noteStatusEl.classList.remove("hud-brand--note");
    }
  }
}

function stopSession({ nextState = "idle" } = {}) {
  isRunning = false;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  if (mediaStream) {
    for (const track of mediaStream.getVideoTracks()) {
      track.removeEventListener("ended", handleTrackEnded);
    }
  }

  stopWebcam(videoEl, mediaStream);
  mediaStream = null;
  lastVideoTime = -1;
  lastFrameMs = 0;
  lastReportedHandCount = -1;
  lastReportedStringCount = -1;
  lastReportedNote = undefined;
  trackManager.reset();
  pluckDetector.reset();
  effects.reset();
  stringManager.reset({ clearFixed: false });
  renderer.clear();

  if (nextState === "idle") {
    audioEngine.suspend();
    setUiState("idle");
  }
}

function handleTrackEnded() {
  stopSession({ nextState: "error" });
  showError(
    new UserFacingError(
      "Camera disconnected",
      "Your webcam stream stopped unexpectedly.",
      [
        "Make sure your camera is still connected and not claimed by another app.",
        "Click Try Again to reconnect.",
      ],
    ),
  );
}

function loop(nowMs) {
  if (!isRunning) return;

  const dtSec = lastFrameMs > 0 ? (nowMs - lastFrameMs) / 1000 : 1 / 60;
  lastFrameMs = nowMs;

  if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
    const aspect = videoEl.videoWidth / videoEl.videoHeight;
    const projectPoint = (pt) => renderer.projectPoint(pt, videoEl.videoWidth, videoEl.videoHeight);
    let isNewFrame = false;

    if (videoEl.currentTime !== lastVideoTime) {
      lastVideoTime = videoEl.currentTime;
      isNewFrame = true;
      const result = tracker.detect(videoEl, nowMs);
      const rawHands = result?.landmarks ?? [];
      trackManager.update(rawHands, nowMs, RENDER_CONFIG.fadeOutMs, aspect);
    }

    const trackedHands = trackManager.getTrackedHands(nowMs);
    stringManager.update(
      trackedHands,
      nowMs,
      projectPoint,
      renderer.viewWidth,
      renderer.viewHeight,
    );

    if (isNewFrame) {
      effects.recordTrails(trackedHands, nowMs);

      const pluckEvents = pluckDetector.detect(
        trackedHands,
        stringManager.fixedStrings,
        nowMs,
        projectPoint,
        renderer.viewWidth,
        renderer.viewHeight,
        { suppressPlucks: Boolean(stringManager.liveString) },
      );

      for (const event of pluckEvents) {
        stringManager.triggerPluck(event.string, event, nowMs);
        effects.spawnPluck(event, nowMs, renderer.viewWidth, renderer.viewHeight);
        audioEngine.playNote(event.string.note, {
          velocity: event.velocity,
          pluckPos: event.pluckU,
        });
      }
    }

    effects.step(dtSec, nowMs);

    const visibleHands = trackManager.getVisibleHands(nowMs, RENDER_CONFIG.fadeOutMs);
    updateHudStatus(trackedHands.length);
    renderer.render(
      visibleHands,
      stringManager.fixedStrings,
      stringManager.liveString,
      effects,
      videoEl.videoWidth,
      videoEl.videoHeight,
      nowMs,
    );
  }

  rafId = requestAnimationFrame(loop);
}

async function startSession() {
  if (isRunning) return;

  // Unlock Web Audio synchronously inside the Start/Try Again click gesture.
  audioEngine.unlock();

  stopSession({ nextState: "starting" });
  setUiState("starting", "Requesting camera access…");

  try {
    mediaStream = await startWebcam(videoEl);
    for (const track of mediaStream.getVideoTracks()) {
      track.addEventListener("ended", handleTrackEnded, { once: true });
    }

    setUiState("starting", "Loading MediaPipe hand tracker…");
    await tracker.init();

    renderer.resize();
    trackManager.reset();
    pluckDetector.reset();
    effects.reset();
    stringManager.reset({ clearFixed: false });
    lastVideoTime = -1;
    lastFrameMs = 0;
    lastReportedHandCount = -1;
    lastReportedStringCount = -1;
    lastReportedNote = undefined;
    updateHudStatus(0);

    isRunning = true;
    setUiState("running");
    rafId = requestAnimationFrame(loop);
  } catch (err) {
    stopSession({ nextState: "error" });
    showError(err);
  }
}

function handleKeyDown(event) {
  if (!isRunning) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = event.target?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || event.target?.isContentEditable) return;

  const key = event.key.toLowerCase();
  if (key === "c") {
    stringManager.clear();
    updateHudStatus(lastReportedHandCount < 0 ? 0 : lastReportedHandCount);
  } else if (key === "u") {
    stringManager.undo();
    updateHudStatus(lastReportedHandCount < 0 ? 0 : lastReportedHandCount);
  }
}

// Keep canvas sizing and landmark/string projection synced across every resize, zoom, or rotation.
const resizeObserver = new ResizeObserver(() => renderer.resize());
resizeObserver.observe(stageEl);
window.addEventListener("resize", () => renderer.resize(), { passive: true });
window.addEventListener("orientationchange", () => renderer.resize(), { passive: true });
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", () => renderer.resize(), { passive: true });
}
videoEl.addEventListener("loadedmetadata", () => renderer.resize());

window.addEventListener("keydown", handleKeyDown);
startBtn.addEventListener("click", startSession);
retryBtn.addEventListener("click", startSession);
stopBtn.addEventListener("click", () => stopSession({ nextState: "idle" }));

window.addEventListener("beforeunload", () => {
  stopSession({ nextState: "idle" });
  tracker.close();
  audioEngine.close();
});

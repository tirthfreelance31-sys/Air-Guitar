/**
 * Air Harp controller (Free play + Learn the song):
 * - Free play: unchanged Stages 1–4 (full-screen mirrored webcam, glowing dots & trails,
 *   pinch-to-create up to 10 E-major strings, swept plucking with Karplus-Strong reverb, C/U shortcuts).
 * - Learn the song: Setup (dotted ghost strings with magnetic snapping + "Set up for me"),
 *   Learn (glow next string, "Left hand" / "Right hand", wait for correct pluck),
 *   Play (1.35 s timing with traveling light cues), Score & Replay.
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
import { LearnModeController } from "./learnMode.js";

const stageEl = document.getElementById("stage");
const videoEl = document.getElementById("webcam");
const canvasEl = document.getElementById("overlay");
const hudEl = document.getElementById("hud");
const noteStatusEl = document.getElementById("note-status");
const stringCountEl = document.getElementById("string-count");
const handStatusEl = document.getElementById("hand-status");
const modeToggleBtn = document.getElementById("mode-toggle-btn");
const keyHintEl = document.getElementById("key-hint");
const stopBtn = document.getElementById("stop-btn");

const learnBannerEl = document.getElementById("learn-banner");
const learnStepEl = document.getElementById("learn-step");
const learnHeadlineEl = document.getElementById("learn-headline");
const learnSublineEl = document.getElementById("learn-subline");
const learnFeedbackEl = document.getElementById("learn-feedback");
const learnControlsEl = document.getElementById("learn-controls");
const autoSetupBtn = document.getElementById("auto-setup-btn");
const goPlayBtn = document.getElementById("go-play-btn");
const skipBtn = document.getElementById("skip-btn");
const restartBtn = document.getElementById("restart-btn");

const scoreLayerEl = document.getElementById("score-layer");
const scoreSongTitleEl = document.getElementById("score-song-title");
const scoreTitleEl = document.getElementById("score-title");
const scoreHitsEl = document.getElementById("score-hits");
const scorePointsEl = document.getElementById("score-points");
const scorePerfectEl = document.getElementById("score-perfect");
const scoreGoodEl = document.getElementById("score-good");
const scoreMissedEl = document.getElementById("score-missed");
const replayBtn = document.getElementById("replay-btn");
const backToLearnBtn = document.getElementById("back-to-learn-btn");
const scoreFreePlayBtn = document.getElementById("score-free-play-btn");

const promptLayerEl = document.getElementById("prompt-layer");
const startPanelEl = document.getElementById("start-panel");
const startBtn = document.getElementById("start-btn");
const startLearnBtn = document.getElementById("start-learn-btn");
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
const learnMode = new LearnModeController();

let mediaStream = null;
let rafId = null;
let lastVideoTime = -1;
let lastFrameMs = 0;
let lastReportedHandCount = -1;
let lastReportedStringCount = -1;
let lastReportedNote = undefined;
let lastLearnSignature = "";
let isRunning = false;
let pendingLaunchMode = "free"; // "free" | "learn"
let savedFreePlayStrings = [];

function currentTransform() {
  if (!videoEl.videoWidth || !videoEl.videoHeight) return null;
  return renderer.getTransform(videoEl.videoWidth, videoEl.videoHeight);
}

function setUiState(state, message = "") {
  stageEl.dataset.state = state;

  if (state === "idle") {
    promptLayerEl.hidden = false;
    startPanelEl.hidden = false;
    errorPanelEl.hidden = true;
    hudEl.hidden = true;
    keyHintEl.hidden = true;
    learnBannerEl.hidden = true;
    learnControlsEl.hidden = true;
    scoreLayerEl.hidden = true;
    startBtn.disabled = false;
    startLearnBtn.disabled = false;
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
    learnBannerEl.hidden = true;
    learnControlsEl.hidden = true;
    scoreLayerEl.hidden = true;
    startBtn.disabled = true;
    startLearnBtn.disabled = true;
    retryBtn.disabled = true;
    loadingStatusEl.hidden = !message;
    loadingStatusEl.textContent = message;
    return;
  }

  if (state === "running") {
    promptLayerEl.hidden = true;
    hudEl.hidden = false;
    startBtn.disabled = false;
    startLearnBtn.disabled = false;
    retryBtn.disabled = false;
    loadingStatusEl.hidden = true;
    syncModeUi(performance.now());
    return;
  }

  if (state === "error") {
    promptLayerEl.hidden = false;
    startPanelEl.hidden = true;
    errorPanelEl.hidden = false;
    hudEl.hidden = true;
    keyHintEl.hidden = true;
    learnBannerEl.hidden = true;
    learnControlsEl.hidden = true;
    scoreLayerEl.hidden = true;
    startBtn.disabled = false;
    startLearnBtn.disabled = false;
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
    if (learnMode.isActive) {
      stringCountEl.textContent = `${sCount} / 8 strings`;
    } else {
      stringCountEl.textContent =
        sCount >= MAX_STRINGS ? `${sCount} / ${MAX_STRINGS} max` : `${sCount} / ${MAX_STRINGS} strings`;
    }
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

function syncModeUi(nowMs) {
  if (!isRunning) return;

  if (!learnMode.isActive) {
    modeToggleBtn.textContent = "Learn the song";
    keyHintEl.hidden = false;
    learnBannerEl.hidden = true;
    learnControlsEl.hidden = true;
    scoreLayerEl.hidden = true;
    lastLearnSignature = "free";
    return;
  }

  modeToggleBtn.textContent = "Free play";
  keyHintEl.hidden = true;

  if (learnMode.phase === "score") {
    learnBannerEl.hidden = true;
    learnControlsEl.hidden = true;
    scoreLayerEl.hidden = false;

    const summary = learnMode.getScoreSummary();
    const sig = `score:${summary.hits}:${summary.score}:${summary.missed}`;
    if (sig !== lastLearnSignature) {
      lastLearnSignature = sig;
      scoreSongTitleEl.textContent = summary.songTitle;
      scoreTitleEl.textContent = summary.message;
      scoreHitsEl.textContent = `${summary.hits} / ${summary.total}`;
      scorePointsEl.textContent = `${summary.score.toLocaleString()} pts`;
      scorePerfectEl.textContent = `Perfect: ${summary.perfect}`;
      scoreGoodEl.textContent = `Good: ${summary.good}`;
      scoreMissedEl.textContent = `Missed: ${summary.missed + summary.skipped}`;
    }
    return;
  }

  scoreLayerEl.hidden = true;
  learnControlsEl.hidden = false;
  autoSetupBtn.hidden = learnMode.phase !== "setup";
  goPlayBtn.hidden = learnMode.phase !== "learn";

  const prompt = learnMode.getPromptState(nowMs);
  if (!prompt) {
    learnBannerEl.hidden = true;
    return;
  }

  learnBannerEl.hidden = false;
  const sig = `${prompt.phase}|${prompt.stepLabel}|${prompt.headline}|${prompt.subline}|${prompt.feedback?.text ?? ""}`;
  if (sig !== lastLearnSignature) {
    lastLearnSignature = sig;
    learnStepEl.textContent = prompt.stepLabel;
    learnHeadlineEl.textContent = prompt.headline;
    learnSublineEl.textContent = prompt.subline;
    if (prompt.feedback) {
      learnFeedbackEl.hidden = false;
      learnFeedbackEl.textContent = prompt.feedback.text;
      learnFeedbackEl.dataset.kind = prompt.feedback.kind;
    } else {
      learnFeedbackEl.hidden = true;
      learnFeedbackEl.textContent = "";
    }
  }
}

function enterLearnMode(nowMs = performance.now()) {
  if (!learnMode.isActive) {
    savedFreePlayStrings = [...stringManager.fixedStrings];
  }
  const transform = currentTransform();
  renderer.resize();
  const empty = learnMode.startSetup(renderer.viewWidth, renderer.viewHeight, transform, nowMs);
  stringManager.setFixedStrings(empty);
  pluckDetector.reset();
  lastReportedStringCount = -1;
  lastReportedNote = undefined;
  lastLearnSignature = "";
  updateHudStatus(Math.max(0, lastReportedHandCount));
  syncModeUi(nowMs);
}

function exitLearnMode() {
  if (!learnMode.isActive) return;
  learnMode.exit();
  stringManager.setFixedStrings(savedFreePlayStrings);
  savedFreePlayStrings = [];
  pluckDetector.reset();
  lastReportedStringCount = -1;
  lastReportedNote = undefined;
  lastLearnSignature = "";
  updateHudStatus(Math.max(0, lastReportedHandCount));
  syncModeUi(performance.now());
}

function chimeString(str, velocity = 0.45) {
  if (!str) return;
  const nowMs = performance.now();
  stringManager.triggerPluck(str, { velocity, direction: 1, pluckU: 0.5 }, nowMs);
  audioEngine.playNote(str.note, { velocity, pluckPos: 0.5 });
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
  lastLearnSignature = "";
  trackManager.reset();
  pluckDetector.reset();
  effects.reset();
  stringManager.reset({ clearFixed: false });
  if (learnMode.isActive) {
    learnMode.exit();
    stringManager.setFixedStrings(savedFreePlayStrings);
    savedFreePlayStrings = [];
  }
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
    const transform = currentTransform();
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

    // Free play pinch behavior stays 100% unchanged; Learn Setup snaps to target ghost; Learn/Play disables stray additions.
    if (!learnMode.isActive) {
      stringManager.update(
        trackedHands,
        nowMs,
        projectPoint,
        renderer.viewWidth,
        renderer.viewHeight,
      );
    } else if (learnMode.phase === "setup") {
      stringManager.update(
        trackedHands,
        nowMs,
        projectPoint,
        renderer.viewWidth,
        renderer.viewHeight,
        {
          allowNewLive: true,
          onCommitLive: (liveSnap, ts) => {
            const res = learnMode.tryCommitSetupPinch(
              liveSnap.a,
              liveSnap.b,
              renderer.viewWidth,
              renderer.viewHeight,
              transform,
              ts,
            );
            if (res.committed && res.string) {
              stringManager.addFixedString(res.string);
              chimeString(res.string, 0.5);
              lastReportedStringCount = -1;
            }
          },
        },
      );
    } else {
      stringManager.update(
        trackedHands,
        nowMs,
        projectPoint,
        renderer.viewWidth,
        renderer.viewHeight,
        { allowNewLive: false },
      );
    }

    if (learnMode.isActive) {
      learnMode.tick(nowMs);
    }

    if (isNewFrame) {
      effects.recordTrails(trackedHands, nowMs);

      const pluckEvents = pluckDetector.detect(
        trackedHands,
        stringManager.fixedStrings,
        nowMs,
        projectPoint,
        renderer.viewWidth,
        renderer.viewHeight,
        {
          suppressPlucks: Boolean(stringManager.liveString) || learnMode.phase === "setup" || learnMode.phase === "score",
        },
      );

      for (const event of pluckEvents) {
        stringManager.triggerPluck(event.string, event, nowMs);
        effects.spawnPluck(event, nowMs, renderer.viewWidth, renderer.viewHeight);
        audioEngine.playNote(event.string.note, {
          velocity: event.velocity,
          pluckPos: event.pluckU,
        });

        if (learnMode.phase === "learn" || learnMode.phase === "play") {
          learnMode.handlePluck(event.string.note, nowMs);
        }
      }
    }

    effects.step(dtSec, nowMs);

    const visibleHands = trackManager.getVisibleHands(nowMs, RENDER_CONFIG.fadeOutMs);
    updateHudStatus(trackedHands.length);
    if (learnMode.isActive) {
      syncModeUi(nowMs);
    }

    const learnOverlay = learnMode.isActive
      ? {
          ghostTarget: learnMode.getCurrentSetupTarget(),
          ghostNearSnap:
            learnMode.phase === "setup" && stringManager.liveString
              ? learnMode.isLiveNearTarget(
                  stringManager.liveString.a,
                  stringManager.liveString.b,
                  renderer.viewWidth,
                  renderer.viewHeight,
                  transform,
                )
              : false,
          highlightedNote: learnMode.getHighlightedNote(nowMs),
          travelingLights: learnMode.getTravelingLights(nowMs),
        }
      : null;

    renderer.render(
      visibleHands,
      stringManager.fixedStrings,
      stringManager.liveString,
      effects,
      videoEl.videoWidth,
      videoEl.videoHeight,
      nowMs,
      learnOverlay,
    );
  }

  rafId = requestAnimationFrame(loop);
}

async function startSession(mode = "free") {
  if (isRunning) return;

  pendingLaunchMode = mode;
  // Unlock Web Audio synchronously inside the Start/Learn/Try Again click gesture.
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
    lastLearnSignature = "";

    isRunning = true;
    if (pendingLaunchMode === "learn") {
      enterLearnMode(performance.now());
    } else {
      updateHudStatus(0);
    }

    setUiState("running");
    rafId = requestAnimationFrame(loop);
  } catch (err) {
    stopSession({ nextState: "error" });
    showError(err);
  }
}

function handleKeyDown(event) {
  if (!isRunning || learnMode.isActive) return;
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
startBtn.addEventListener("click", () => startSession("free"));
startLearnBtn.addEventListener("click", () => startSession("learn"));
retryBtn.addEventListener("click", () => startSession(pendingLaunchMode));
stopBtn.addEventListener("click", () => stopSession({ nextState: "idle" }));

modeToggleBtn.addEventListener("click", () => {
  if (!isRunning) return;
  if (learnMode.isActive) {
    exitLearnMode();
  } else {
    enterLearnMode(performance.now());
  }
});

autoSetupBtn.addEventListener("click", () => {
  if (!isRunning || learnMode.phase !== "setup") return;
  const nowMs = performance.now();
  const { fixedStrings, addedStrings } = learnMode.autoSetupAll(
    stringManager.fixedStrings,
    nowMs,
    renderer.viewWidth,
    renderer.viewHeight,
    currentTransform(),
  );
  stringManager.setFixedStrings(fixedStrings);
  // Gentle quick shimmer on the newly placed chord
  if (addedStrings.length > 0) {
    chimeString(addedStrings[0], 0.42);
  }
  lastReportedStringCount = -1;
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

goPlayBtn.addEventListener("click", () => {
  if (!isRunning || learnMode.phase !== "learn") return;
  const nowMs = performance.now();
  learnMode.startPlay(nowMs);
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

skipBtn.addEventListener("click", () => {
  if (!isRunning || !learnMode.isActive) return;
  const nowMs = performance.now();
  const res = learnMode.skip(
    stringManager.fixedStrings,
    nowMs,
    renderer.viewWidth,
    renderer.viewHeight,
    currentTransform(),
  );
  if (res.addedString) {
    stringManager.addFixedString(res.addedString);
    chimeString(res.addedString, 0.45);
    lastReportedStringCount = -1;
  }
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

restartBtn.addEventListener("click", () => {
  if (!isRunning || !learnMode.isActive) return;
  const nowMs = performance.now();
  const res = learnMode.restart(nowMs, renderer.viewWidth, renderer.viewHeight, currentTransform());
  if (res.action === "setup" && res.fixedStrings) {
    stringManager.setFixedStrings(res.fixedStrings);
    lastReportedStringCount = -1;
  }
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

replayBtn.addEventListener("click", () => {
  if (!isRunning) return;
  const nowMs = performance.now();
  learnMode.startPlay(nowMs);
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

backToLearnBtn.addEventListener("click", () => {
  if (!isRunning) return;
  const nowMs = performance.now();
  learnMode.startLearn(nowMs);
  lastLearnSignature = "";
  syncModeUi(nowMs);
});

scoreFreePlayBtn.addEventListener("click", () => {
  if (!isRunning) return;
  exitLearnMode();
});

window.addEventListener("beforeunload", () => {
  stopSession({ nextState: "idle" });
  tracker.close();
  audioEngine.close();
});

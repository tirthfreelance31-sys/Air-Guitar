/**
 * Pinned MediaPipe Tasks Vision version and Stage 1 tracking parameters.
 * No bundler required; loaded directly by ES modules in the browser.
 */
export const MEDIAPIPE_VERSION = "0.10.35";

export const MEDIAPIPE_CONFIG = Object.freeze({
  moduleUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`,
  wasmBaseUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`,
  modelAssetUrl:
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
  numHands: 2,
  minHandDetectionConfidence: 0.5,
  minHandPresenceConfidence: 0.5,
  minTrackingConfidence: 0.5,
});

/**
 * MediaPipe hand landmark indices for the 5 fingertips:
 * Thumb (4), Index (8), Middle (12), Ring (16), Pinky (20).
 */
export const FINGERTIPS = Object.freeze([
  Object.freeze({ index: 4, name: "thumb", color: "#fbbf24" }), // Warm amber
  Object.freeze({ index: 8, name: "index", color: "#38e8ff" }), // Luminous cyan
  Object.freeze({ index: 12, name: "middle", color: "#4af2b6" }), // Seafoam mint
  Object.freeze({ index: 16, name: "ring", color: "#ff8c69" }), // Coral rose
  Object.freeze({ index: 20, name: "pinky", color: "#7cb9ff" }), // Soft sky blue
]);

/**
 * One Euro Filter tuning (in normalized [0, 1] mirrored video space).
 * - Lower minCutoff => calmer dot when holding still.
 * - Higher beta => faster response during quick sweeps / plucks.
 */
export const SMOOTHING_CONFIG = Object.freeze({
  minCutoff: 1.4,
  beta: 18.0,
  dCutoff: 1.0,
  /** Maximum normalized palm-centroid distance to keep matching an existing track slot. */
  maxMatchDistance: 0.28,
  /** Keep a track slot briefly across 1–2 missed frames so filter state stays smooth. */
  missedGraceMs: 140,
});

export const RENDER_CONFIG = Object.freeze({
  /** Core luminous dot radius in CSS px (scales subtly with viewport size). */
  baseDotRadius: 5.5,
  /** Outer soft glow radius multiplier relative to core dot radius. */
  glowScale: 4.8,
  /** Fade-out duration in ms when a fingertip disappears. */
  fadeOutMs: 110,
});

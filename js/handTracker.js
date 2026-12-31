/**
 * Loads pinned MediaPipe Tasks Vision HandLandmarker for real-time 2-hand tracking.
 */
import { MEDIAPIPE_CONFIG, MEDIAPIPE_VERSION } from "./config.js";
import { UserFacingError } from "./camera.js";

export class HandTracker {
  constructor() {
    this.landmarker = null;
    this.lastTimestampMs = -1;
    this.delegate = "GPU";
  }

  async init() {
    if (this.landmarker) return;

    let visionModule;
    try {
      visionModule = await import(MEDIAPIPE_CONFIG.moduleUrl);
    } catch (err) {
      throw new UserFacingError(
        "Failed to load hand tracker",
        `Could not download MediaPipe Tasks Vision v${MEDIAPIPE_VERSION} from the CDN.`,
        [
          "Check your internet connection and verify cdn.jsdelivr.net is reachable.",
          "Disable ad-blockers or strict firewalls that might block WebAssembly modules, then click Try Again.",
        ],
        err,
      );
    }

    const { FilesetResolver, HandLandmarker } = visionModule;

    let fileset;
    try {
      fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_CONFIG.wasmBaseUrl);
    } catch (err) {
      throw new UserFacingError(
        "Failed to load tracking runtime",
        "MediaPipe's WebAssembly runtime could not be initialized.",
        [
          "Check your network connection and click Try Again.",
          "Try a modern Chromium, Safari, or Firefox browser with WebAssembly enabled.",
        ],
        err,
      );
    }

    const createWithDelegate = async (delegate) =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_CONFIG.modelAssetUrl,
          delegate,
        },
        runningMode: "VIDEO",
        numHands: MEDIAPIPE_CONFIG.numHands,
        minHandDetectionConfidence: MEDIAPIPE_CONFIG.minHandDetectionConfidence,
        minHandPresenceConfidence: MEDIAPIPE_CONFIG.minHandPresenceConfidence,
        minTrackingConfidence: MEDIAPIPE_CONFIG.minTrackingConfidence,
      });

    try {
      this.landmarker = await createWithDelegate("GPU");
      this.delegate = "GPU";
    } catch {
      try {
        this.landmarker = await createWithDelegate("CPU");
        this.delegate = "CPU";
      } catch (err) {
        throw new UserFacingError(
          "Hand tracking model unavailable",
          "Could not download or initialize the MediaPipe hand landmark model.",
          [
            "Ensure storage.googleapis.com is reachable from your network.",
            "Click Try Again to retry loading the model.",
          ],
          err,
        );
      }
    }
  }

  /**
   * Run hand detection on the current video frame using a strictly monotonic timestamp.
   *
   * @param {HTMLVideoElement} videoElement
   * @param {number} timestampMs
   * @returns {import("@mediapipe/tasks-vision").HandLandmarkerResult | null}
   */
  detect(videoElement, timestampMs) {
    if (!this.landmarker || videoElement.readyState < 2 || videoElement.videoWidth === 0) {
      return null;
    }
    // MediaPipe VIDEO mode requires strictly increasing timestamps.
    const safeTimestamp =
      timestampMs > this.lastTimestampMs ? timestampMs : this.lastTimestampMs + 0.01;
    this.lastTimestampMs = safeTimestamp;
    return this.landmarker.detectForVideo(videoElement, safeTimestamp);
  }

  close() {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore teardown errors during shutdown.
      }
      this.landmarker = null;
    }
    this.lastTimestampMs = -1;
  }
}

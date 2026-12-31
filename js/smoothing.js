/**
 * One Euro Filter (Casiez et al., 2012) for low-jitter, low-latency fingertip tracking,
 * plus persistent 2-hand track assignment so swapped MediaPipe indices don't jump.
 */
import { FINGERTIPS, SMOOTHING_CONFIG } from "./config.js";
import { mirrorNormalizedPoint } from "./coords.js";
import { computePinchRatio, updatePinchHysteresis } from "./strings.js";

const TWO_PI = Math.PI * 2;
const MIN_DT = 1 / 240;
const MAX_DT = 0.25;

function alphaForCutoff(cutoffHz, dtSec) {
  const tau = 1 / (TWO_PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
}

export class OneEuroFilter {
  constructor({
    minCutoff = SMOOTHING_CONFIG.minCutoff,
    beta = SMOOTHING_CONFIG.beta,
    dCutoff = SMOOTHING_CONFIG.dCutoff,
  } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  reset() {
    this.initialized = false;
    this.lastValue = 0;
    this.lastDerivative = 0;
    this.lastTimestampMs = 0;
  }

  filter(value, timestampMs) {
    if (!this.initialized) {
      this.initialized = true;
      this.lastValue = value;
      this.lastDerivative = 0;
      this.lastTimestampMs = timestampMs;
      return value;
    }

    const rawDt = (timestampMs - this.lastTimestampMs) / 1000;
    this.lastTimestampMs = timestampMs;

    if (rawDt <= 0) {
      return this.lastValue;
    }

    const dt = Math.min(MAX_DT, Math.max(MIN_DT, rawDt));
    const derivative = (value - this.lastValue) / dt;
    const dAlpha = alphaForCutoff(this.dCutoff, dt);
    const smoothedDerivative =
      this.lastDerivative + dAlpha * (derivative - this.lastDerivative);

    const cutoff = this.minCutoff + this.beta * Math.abs(smoothedDerivative);
    const alpha = alphaForCutoff(cutoff, dt);
    const smoothedValue = this.lastValue + alpha * (value - this.lastValue);

    this.lastValue = smoothedValue;
    this.lastDerivative = smoothedDerivative;
    return smoothedValue;
  }
}

export class Point2DSmoother {
  constructor(options = {}) {
    this.fx = new OneEuroFilter(options);
    this.fy = new OneEuroFilter(options);
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
  }

  filter(x, y, timestampMs) {
    return {
      x: this.fx.filter(x, timestampMs),
      y: this.fy.filter(y, timestampMs),
    };
  }
}

/**
 * Compute a stable palm centroid in mirrored normalized coordinates using wrist + MCP joints.
 */
function computePalmCentroid(rawLandmarks) {
  const anchorIndices = [0, 5, 9, 13, 17];
  let sumX = 0;
  let sumY = 0;
  for (const idx of anchorIndices) {
    const pt = rawLandmarks[idx];
    sumX += 1 - pt.x;
    sumY += pt.y;
  }
  return {
    x: sumX / anchorIndices.length,
    y: sumY / anchorIndices.length,
  };
}

function createTrackSlot(id) {
  return {
    id,
    active: false,
    centroid: { x: 0, y: 0 },
    lastSeenMs: -Infinity,
    pinched: false,
    pinchRatio: 1,
    pinchPoint: { x: 0, y: 0 },
    smoothers: FINGERTIPS.map(() => new Point2DSmoother()),
    points: FINGERTIPS.map((tip) => ({
      ...tip,
      x: 0,
      y: 0,
    })),
  };
}

/**
 * Tracks up to `maxHands` persistent hand slots so each fingertip's filter state
 * stays attached to the same physical hand even if MediaPipe reorders results.
 */
export class HandTrackManager {
  constructor(maxHands = 2) {
    this.slots = Array.from({ length: maxHands }, (_, i) => createTrackSlot(i));
  }

  reset() {
    for (const slot of this.slots) {
      slot.active = false;
      slot.lastSeenMs = -Infinity;
      slot.pinched = false;
      slot.pinchRatio = 1;
      for (const smoother of slot.smoothers) {
        smoother.reset();
      }
    }
  }

  /**
   * Update track slots from raw MediaPipe HandLandmarker landmarks.
   *
   * @param {Array<Array<{x: number, y: number, z?: number}>>} rawHands
   * @param {number} timestampMs
   * @param {number} [fadeOutMs=110]
   * @param {number} [videoAspect=16/9]
   * @returns {Array<{id: number, opacity: number, pinched: boolean, pinchRatio: number, pinchPoint: {x: number, y: number}, points: Array<{index: number, name: string, color: string, x: number, y: number}>}>}
   */
  update(rawHands, timestampMs, fadeOutMs = 110, videoAspect = 16 / 9) {
    const detections = (rawHands ?? []).slice(0, this.slots.length).map((landmarks) => ({
      landmarks,
      centroid: computePalmCentroid(landmarks),
    }));

    const matchedSlots = new Set();
    const matchedDetections = new Set();

    // Greedy global closest-pair matching between active slots and new detections.
    const candidates = [];
    for (let s = 0; s < this.slots.length; s += 1) {
      const slot = this.slots[s];
      if (!slot.active && timestampMs - slot.lastSeenMs > SMOOTHING_CONFIG.missedGraceMs) {
        continue;
      }
      for (let d = 0; d < detections.length; d += 1) {
        const dx = detections[d].centroid.x - slot.centroid.x;
        const dy = detections[d].centroid.y - slot.centroid.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= SMOOTHING_CONFIG.maxMatchDistance) {
          candidates.push({ s, d, dist });
        }
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    for (const { s, d } of candidates) {
      if (matchedSlots.has(s) || matchedDetections.has(d)) continue;
      matchedSlots.add(s);
      matchedDetections.add(d);
      this._applyDetection(this.slots[s], detections[d], timestampMs, false, videoAspect);
    }

    // Assign any remaining detections to inactive/expired slots (fresh filter reset).
    for (let d = 0; d < detections.length; d += 1) {
      if (matchedDetections.has(d)) continue;
      const freeSlot = this.slots.find((_, s) => !matchedSlots.has(s));
      if (!freeSlot) break;
      matchedSlots.add(freeSlot.id);
      matchedDetections.add(d);
      this._applyDetection(freeSlot, detections[d], timestampMs, true, videoAspect);
    }

    // Clear pinch immediately on slots that were not matched this frame.
    for (const slot of this.slots) {
      if (!matchedSlots.has(slot.id)) {
        slot.pinched = false;
        slot.pinchRatio = 1;
      }
    }

    return this.getVisibleHands(timestampMs, fadeOutMs);
  }

  /**
   * Return currently active hands matched on the most recent frame (excluding fading ghosts).
   * @param {number} timestampMs
   */
  getTrackedHands(timestampMs) {
    const active = [];
    for (const slot of this.slots) {
      if (!slot.active || slot.lastSeenMs === -Infinity) continue;
      const ageMs = Math.max(0, timestampMs - slot.lastSeenMs);
      if (ageMs <= 60) {
        active.push({
          id: slot.id,
          pinched: slot.pinched,
          pinchRatio: slot.pinchRatio,
          pinchPoint: slot.pinchPoint,
          points: slot.points,
        });
      }
    }
    return active;
  }

  /**
   * Read the latest smoothed fingertips with fade-out opacity at `timestampMs`
   * without advancing or double-filtering the One Euro state.
   */
  getVisibleHands(timestampMs, fadeOutMs = 110) {
    const visibleHands = [];
    for (const slot of this.slots) {
      if (slot.lastSeenMs === -Infinity) continue;
      const ageMs = Math.max(0, timestampMs - slot.lastSeenMs);

      if (slot.active && ageMs <= 45 + fadeOutMs) {
        const opacity = ageMs <= 45 ? 1 : Math.max(0, 1 - (ageMs - 45) / fadeOutMs);
        visibleHands.push({
          id: slot.id,
          opacity,
          pinched: slot.pinched,
          pinchRatio: slot.pinchRatio,
          pinchPoint: slot.pinchPoint,
          points: slot.points,
        });
      } else if (ageMs > SMOOTHING_CONFIG.missedGraceMs) {
        slot.active = false;
        slot.pinched = false;
        slot.pinchRatio = 1;
        for (const smoother of slot.smoothers) {
          smoother.reset();
        }
      }
    }
    return visibleHands;
  }

  _applyDetection(slot, detection, timestampMs, resetFilters, videoAspect) {
    if (resetFilters) {
      slot.pinched = false;
      slot.pinchRatio = 1;
      for (const smoother of slot.smoothers) {
        smoother.reset();
      }
    }

    slot.active = true;
    slot.lastSeenMs = timestampMs;
    slot.centroid = detection.centroid;

    for (let i = 0; i < FINGERTIPS.length; i += 1) {
      const tip = FINGERTIPS[i];
      const mirrored = mirrorNormalizedPoint(detection.landmarks[tip.index]);
      const smoothed = slot.smoothers[i].filter(mirrored.x, mirrored.y, timestampMs);
      slot.points[i].x = smoothed.x;
      slot.points[i].y = smoothed.y;
    }

    // Pinch ratio uses aspect-corrected palm-scale-invariant thumb (4) to index (8) distance.
    const ratio = computePinchRatio(detection.landmarks, videoAspect);
    slot.pinchRatio = ratio;
    slot.pinched = updatePinchHysteresis(slot.pinched, ratio);

    // Pinch point is the smoothed midpoint between thumb tip (index 0) and index tip (index 1).
    slot.pinchPoint = {
      x: (slot.points[0].x + slot.points[1].x) / 2,
      y: (slot.points[0].y + slot.points[1].y) / 2,
    };
  }
}

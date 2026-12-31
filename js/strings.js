/**
 * Stage 2 Air Harp string model:
 * - E major scale from C#5 (longest, violet) to E6 (shortest, cyan).
 * - Scale-invariant pinch detection with hysteresis to prevent flicker.
 * - Up to 10 fixed strings stored in normalized mirrored video coordinates.
 */

export const MAX_STRINGS = 10;

/**
 * Ascending E major notes mapped longest (index 0: C#5) -> shortest (index 9: E6).
 */
export const E_MAJOR_NOTES = Object.freeze([
  "C#5",
  "D#5",
  "E5",
  "F#5",
  "G#5",
  "A5",
  "B5",
  "C#6",
  "D#6",
  "E6",
]);

export const PINCH_CONFIG = Object.freeze({
  /** Thumb-to-index / palm-size ratio required to start a pinch. */
  engageRatio: 0.34,
  /** Higher ratio required to release a pinch (dead-band prevents flicker). */
  releaseRatio: 0.48,
  /** Hold a live string briefly if tracking drops for a frame or two. */
  releaseGraceMs: 160,
  /** Minimum rendered pixel length required to commit a placed string. */
  minStringLengthPx: 20,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Convert an HSL color descriptor into a Canvas-compatible hsla() string.
 * @param {{h: number, s: number, l: number}} hsl
 * @param {number} alpha
 * @returns {string}
 */
export function hsla(hsl, alpha) {
  return `hsla(${hsl.h.toFixed(1)}, ${hsl.s.toFixed(1)}%, ${hsl.l.toFixed(1)}%, ${alpha})`;
}

/**
 * Interpolate string color smoothly from cyan (t=0, shortest) to violet (t=1, longest).
 * @param {number} lengthT Normalized length in [0, 1].
 * @returns {{h: number, s: number, l: number, css: string}}
 */
export function colorForLengthT(lengthT) {
  const t = clamp(lengthT, 0, 1);
  const h = 188 + t * (272 - 188); // cyan (188deg) -> violet (272deg)
  const s = 93 - t * 5;
  const l = 62 + t * 6;
  return {
    h,
    s,
    l,
    css: `hsl(${h.toFixed(1)}, ${s.toFixed(1)}%, ${l.toFixed(1)}%)`,
  };
}

/**
 * Compute comfortable viewport-relative min/max span bounds for mapping length -> note.
 * @param {number} viewWidth
 * @param {number} viewHeight
 * @returns {{minLen: number, maxLen: number}}
 */
export function getLengthBounds(viewWidth, viewHeight) {
  const minDim = Math.max(1, Math.min(viewWidth, viewHeight));
  const minLen = Math.max(44, minDim * 0.11);
  const maxLen = Math.max(minLen + 100, Math.min(viewWidth * 0.72, viewHeight * 1.18));
  return { minLen, maxLen };
}

/**
 * Map a rendered string pixel length into an E major note (C#5..E6) and cyan-violet color.
 * Longest => C#5 (violet, t=1). Shortest => E6 (cyan, t=0).
 *
 * @param {number} lengthPx
 * @param {number} viewWidth
 * @param {number} viewHeight
 * @returns {{note: string, noteIndex: number, lengthT: number, color: {h: number, s: number, l: number, css: string}}}
 */
export function mapLengthToNote(lengthPx, viewWidth, viewHeight) {
  const { minLen, maxLen } = getLengthBounds(viewWidth, viewHeight);
  const lengthT = clamp((lengthPx - minLen) / (maxLen - minLen), 0, 1);
  const noteIndex = Math.round((1 - lengthT) * (E_MAJOR_NOTES.length - 1));
  return {
    note: E_MAJOR_NOTES[noteIndex],
    noteIndex,
    lengthT,
    color: colorForLengthT(lengthT),
  };
}

/**
 * Return normalized pitch-length factor [0..1] for an E-major note name.
 * E6 (shortest, cyan) => 0. C#5 (longest, violet) => 1.
 */
export function getNoteLengthT(note) {
  const idx = E_MAJOR_NOTES.indexOf(note);
  if (idx < 0) return 0.5;
  return 1 - idx / (E_MAJOR_NOTES.length - 1);
}

/**
 * Return the canonical cyan-to-violet HSL color descriptor for an E-major note name.
 */
export function getNoteColor(note) {
  return colorForLengthT(getNoteLengthT(note));
}

/**
 * Compute aspect-corrected, palm-scale-invariant thumb-index pinch ratio.
 * Lower values mean thumb tip (4) and index tip (8) are closer together.
 *
 * @param {Array<{x: number, y: number}>} rawLandmarks
 * @param {number} [aspect=16/9] Video width / height ratio.
 * @returns {number}
 */
export function computePinchRatio(rawLandmarks, aspect = 16 / 9) {
  const thumb = rawLandmarks[4];
  const index = rawLandmarks[8];
  const wrist = rawLandmarks[0];
  const indexMcp = rawLandmarks[5];
  const middleMcp = rawLandmarks[9];
  const pinkyMcp = rawLandmarks[17];

  const tipDist = Math.hypot((thumb.x - index.x) * aspect, thumb.y - index.y);
  const palmVertical = Math.hypot((wrist.x - middleMcp.x) * aspect, wrist.y - middleMcp.y);
  const palmHorizontal = Math.hypot((indexMcp.x - pinkyMcp.x) * aspect, indexMcp.y - pinkyMcp.y);
  const palmSize = Math.max(palmVertical, palmHorizontal * 1.25, 0.001);

  return tipDist / palmSize;
}

/**
 * Apply hysteresis to update a single hand slot's pinched state.
 * @param {boolean} wasPinched
 * @param {number} ratio
 * @returns {boolean}
 */
export function updatePinchHysteresis(wasPinched, ratio) {
  if (wasPinched) {
    return ratio < PINCH_CONFIG.releaseRatio;
  }
  return ratio <= PINCH_CONFIG.engageRatio;
}

/**
 * Manages live two-hand pinch stretching and up to MAX_STRINGS fixed strings.
 * Fixed strings store endpoints in normalized mirrored video space so they remain
 * locked to the scene when the browser window resizes.
 */
export class StringManager {
  constructor(maxStrings = MAX_STRINGS) {
    this.maxStrings = maxStrings;
    this.fixedStrings = [];
    this.liveString = null;
    this.bothLostSinceMs = null;
    this.nextId = 1;
    /** Prevent immediately starting a new string after Clear until hands release. */
    this.requireReleaseBeforeNew = false;
    this.lastPluckedNote = null;
  }

  get count() {
    return this.fixedStrings.length;
  }

  get isFull() {
    return this.fixedStrings.length >= this.maxStrings;
  }

  /**
   * Update live string / commit on release based on currently tracked hands.
   *
   * @param {Array<{id: number, pinched: boolean, pinchPoint: {x: number, y: number} | null}>} hands
   * @param {number} timestampMs
   * @param {(pt: {x: number, y: number}) => {x: number, y: number}} projectPointFn
   * @param {number} viewWidth
   * @param {number} viewHeight
   */
  update(hands, timestampMs, projectPointFn, viewWidth, viewHeight, options = {}) {
    const { allowNewLive = true, onCommitLive = null } = options;
    const pinchedHands = (hands ?? []).filter((hand) => hand.pinched && hand.pinchPoint);
    const bothPinching = pinchedHands.length >= 2;

    if (!bothPinching && this.requireReleaseBeforeNew) {
      this.requireReleaseBeforeNew = false;
    }

    if (bothPinching) {
      this.bothLostSinceMs = null;

      if (!allowNewLive && !this.liveString) {
        return;
      }

      if (this.requireReleaseBeforeNew || (this.isFull && !this.liveString)) {
        return;
      }

      const [h1, h2] = pinchedHands;
      const a = { x: h1.pinchPoint.x, y: h1.pinchPoint.y };
      const b = { x: h2.pinchPoint.x, y: h2.pinchPoint.y };
      const pa = projectPointFn(a);
      const pb = projectPointFn(b);
      const lengthPx = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      const mapping = mapLengthToNote(lengthPx, viewWidth, viewHeight);

      this.liveString = {
        id: this.liveString?.id ?? this.nextId,
        a,
        b,
        lengthPx,
        note: mapping.note,
        noteIndex: mapping.noteIndex,
        lengthT: mapping.lengthT,
        color: mapping.color,
        isLive: true,
      };
      return;
    }

    // If a live string exists, wait briefly across transient tracking drops before fixing.
    if (this.liveString) {
      if (this.bothLostSinceMs === null) {
        this.bothLostSinceMs = timestampMs;
      }

      const anyVisibleReleased = hands.length >= 2 && hands.some((h) => !h.pinched);
      const graceExpired = timestampMs - this.bothLostSinceMs >= PINCH_CONFIG.releaseGraceMs;

      if (anyVisibleReleased || graceExpired) {
        this._commitLiveString(timestampMs, onCommitLive);
      }
    }
  }

  _commitLiveString(timestampMs, onCommitLive = null) {
    if (!this.liveString) return;

    const liveSnapshot = this.liveString;
    this.liveString = null;
    this.bothLostSinceMs = null;

    if (typeof onCommitLive === "function") {
      onCommitLive(liveSnapshot, timestampMs);
      return;
    }

    if (!this.isFull && liveSnapshot.lengthPx >= PINCH_CONFIG.minStringLengthPx) {
      this.fixedStrings.push({
        id: this.nextId++,
        a: { ...liveSnapshot.a },
        b: { ...liveSnapshot.b },
        note: liveSnapshot.note,
        noteIndex: liveSnapshot.noteIndex,
        lengthT: liveSnapshot.lengthT,
        color: liveSnapshot.color,
        isLive: false,
        createdAtMs: timestampMs,
        lastPluckedMs: -Infinity,
        pluckVelocity: 0,
        pluckDir: 1,
        pluckU: 0.5,
      });
      this.lastPluckedNote = null;
    }
  }

  /**
   * Replace the fixed string list (used when entering/exiting Learn mode).
   */
  setFixedStrings(strings) {
    this.fixedStrings = Array.isArray(strings) ? [...strings] : [];
    this.liveString = null;
    this.bothLostSinceMs = null;
    this.lastPluckedNote = null;
  }

  /**
   * Append a single pre-built fixed string (e.g. a snapped Learn setup string).
   */
  addFixedString(str) {
    if (!str) return;
    this.fixedStrings.push(str);
    this.lastPluckedNote = str.note;
  }

  /**
   * Apply a detected pluck event to a fixed string so the renderer vibrates and flashes it.
   */
  triggerPluck(str, { velocity, direction, pluckU }, timestampMs) {
    str.lastPluckedMs = timestampMs;
    str.pluckVelocity = velocity;
    str.pluckDir = direction;
    str.pluckU = pluckU;
    this.lastPluckedNote = str.note;
  }

  /**
   * Undo the most recently fixed string.
   * @returns {object | null} Removed string, or null if none.
   */
  undo() {
    if (this.fixedStrings.length === 0) return null;
    const removed = this.fixedStrings.pop();
    if (this.lastPluckedNote === removed.note) {
      this.lastPluckedNote = null;
    }
    return removed;
  }

  /**
   * Clear all fixed strings and cancel any active live string.
   */
  clear() {
    this.fixedStrings.length = 0;
    this.liveString = null;
    this.bothLostSinceMs = null;
    this.requireReleaseBeforeNew = true;
    this.lastPluckedNote = null;
  }

  /**
   * Reset transient live pinch state (e.g. when stopping the webcam session).
   * Keeps or clears fixed strings based on `clearFixed`.
   */
  reset({ clearFixed = false } = {}) {
    this.liveString = null;
    this.bothLostSinceMs = null;
    this.requireReleaseBeforeNew = false;
    this.lastPluckedNote = null;
    if (clearFixed) {
      this.fixedStrings.length = 0;
    }
  }

  /**
   * Get the note label to display top-left (live string > latest plucked > latest fixed).
   * @returns {string | null}
   */
  getLatestNote() {
    if (this.liveString) return this.liveString.note;
    if (this.lastPluckedNote) return this.lastPluckedNote;
    if (this.fixedStrings.length > 0) {
      return this.fixedStrings[this.fixedStrings.length - 1].note;
    }
    return null;
  }
}

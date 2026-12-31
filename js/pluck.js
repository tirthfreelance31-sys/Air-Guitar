/**
 * Swept segment-segment fingertip-to-string crossing detector.
 * Checks each fingertip's path between frames so fast swipes never miss a string,
 * with per-string cooldown, newly-placed grace period, and swipe-speed velocity scaling.
 */

export const PLUCK_CONFIG = Object.freeze({
  /** Minimum ms before the same string can be plucked again. */
  cooldownMs: 160,
  /** Brief grace after releasing a pinch to place a string so it doesn't self-pluck. */
  newlyCreatedGraceMs: 220,
  /** Maximum elapsed time to connect previous and current fingertip positions. */
  maxPrevAgeMs: 140,
  /** Ignore tiny sub-pixel jitter crossings. */
  minMovePx: 1.5,
  /** Ignore unrealistic teleports (>65% of screen diagonal in one frame). */
  maxJumpDiagonalRatio: 0.65,
});

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pure 2D segment-segment intersection between swipe (p1 -> p2) and string (a -> b).
 *
 * @param {{x: number, y: number}} p1
 * @param {{x: number, y: number}} p2
 * @param {{x: number, y: number}} a
 * @param {{x: number, y: number}} b
 * @returns {{t: number, u: number, x: number, y: number} | null}
 */
export function intersectSegments(p1, p2, a, b) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;

  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-6) {
    return null;
  }

  const qpx = a.x - p1.x;
  const qpy = a.y - p1.y;
  const t = (qpx * sy - qpy * sx) / denom;
  const u = (qpx * ry - qpy * rx) / denom;

  if (t >= 0 && t <= 1 && u >= 0.02 && u <= 0.98) {
    return {
      t,
      u,
      x: a.x + u * sx,
      y: a.y + u * sy,
    };
  }

  return null;
}

/**
 * Map swipe pixel speed and string normal component to normalized musical velocity [0.22..1].
 */
export function computePluckVelocity(dx, dy, stringDx, stringDy, dtSec, viewWidth, viewHeight) {
  const stringLen = Math.hypot(stringDx, stringDy) || 1;
  const nx = -stringDy / stringLen;
  const ny = stringDx / stringLen;
  const perpDot = dx * nx + dy * ny;
  const distPx = Math.hypot(dx, dy);

  const effectiveSpeed = (0.38 * distPx + 0.62 * Math.abs(perpDot)) / Math.max(1 / 240, dtSec);
  const minDim = Math.max(1, Math.min(viewWidth, viewHeight));
  const minSpeed = minDim * 0.14;
  const maxSpeed = minDim * 2.1;

  const norm = clamp((effectiveSpeed - minSpeed) / (maxSpeed - minSpeed), 0, 1);
  const velocity = 0.22 + 0.78 * Math.pow(norm, 0.72);
  const direction = perpDot >= 0 ? 1 : -1;

  return { velocity, direction, speedPxPerSec: effectiveSpeed };
}

export class PluckDetector {
  constructor() {
    /** Map<"slotId:tipIndex", {x: number, y: number, timestampMs: number}> */
    this.prevPoints = new Map();
  }

  reset() {
    this.prevPoints.clear();
  }

  /**
   * Detect all string plucks caused by fingertips moving between the previous and current frame.
   * Positions are stored in normalized mirrored video space so window resizes never cause fake hits.
   *
   * @param {Array<{id: number, pinched?: boolean, points: Array<{index: number, x: number, y: number}>}>} trackedHands
   * @param {Array<{id: number, note: string, a: {x: number, y: number}, b: {x: number, y: number}, createdAtMs?: number, lastPluckedMs?: number}>} fixedStrings
   * @param {number} timestampMs
   * @param {(pt: {x: number, y: number}) => {x: number, y: number}} projectPointFn
   * @param {number} viewWidth
   * @param {number} viewHeight
   * @param {object} [options]
   * @param {boolean} [options.suppressPlucks=false] True while stretching a live string.
   * @returns {Array<{string: object, velocity: number, direction: number, pluckU: number, hitPos: {x: number, y: number}}>}
   */
  detect(
    trackedHands,
    fixedStrings,
    timestampMs,
    projectPointFn,
    viewWidth,
    viewHeight,
    { suppressPlucks = false } = {},
  ) {
    const events = [];
    const seenKeys = new Set();
    const maxJumpPx = Math.hypot(viewWidth, viewHeight) * PLUCK_CONFIG.maxJumpDiagonalRatio;

    // Pre-project fixed strings once per detection step.
    const projectedStrings =
      !suppressPlucks && fixedStrings.length > 0
        ? fixedStrings.map((str) => {
            const pa = projectPointFn(str.a);
            const pb = projectPointFn(str.b);
            return { str, pa, pb, dx: pb.x - pa.x, dy: pb.y - pa.y };
          })
        : [];

    for (const hand of trackedHands ?? []) {
      for (const tip of hand.points ?? []) {
        const key = `${hand.id}:${tip.index}`;
        seenKeys.add(key);

        const prev = this.prevPoints.get(key);
        const currNorm = { x: tip.x, y: tip.y };
        this.prevPoints.set(key, { x: currNorm.x, y: currNorm.y, timestampMs });

        if (!prev || projectedStrings.length === 0) continue;

        const dtMs = timestampMs - prev.timestampMs;
        if (dtMs <= 0 || dtMs > PLUCK_CONFIG.maxPrevAgeMs) continue;

        const p1 = projectPointFn(prev);
        const p2 = projectPointFn(currNorm);
        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const moveDist = Math.hypot(dx, dy);

        if (moveDist < PLUCK_CONFIG.minMovePx || moveDist > maxJumpPx) continue;

        const dtSec = dtMs / 1000;

        for (const item of projectedStrings) {
          const { str, pa, pb, dx: sdx, dy: sdy } = item;

          if (
            typeof str.createdAtMs === "number" &&
            timestampMs - str.createdAtMs < PLUCK_CONFIG.newlyCreatedGraceMs
          ) {
            continue;
          }

          if (
            typeof str.lastPluckedMs === "number" &&
            timestampMs - str.lastPluckedMs < PLUCK_CONFIG.cooldownMs
          ) {
            continue;
          }

          const hit = intersectSegments(p1, p2, pa, pb);
          if (!hit) continue;

          const { velocity, direction } = computePluckVelocity(
            dx,
            dy,
            sdx,
            sdy,
            dtSec,
            viewWidth,
            viewHeight,
          );

          // Record cooldown immediately so multiple fingers hitting the same string in one frame don't stack.
          str.lastPluckedMs = timestampMs;

          events.push({
            string: str,
            velocity,
            direction,
            pluckU: clamp(hit.u, 0.08, 0.92),
            hitPos: { x: hit.x, y: hit.y },
          });
        }
      }
    }

    // Prune stale fingertip entries from hands that left the frame.
    for (const [key, prev] of this.prevPoints) {
      if (!seenKeys.has(key) && timestampMs - prev.timestampMs > PLUCK_CONFIG.maxPrevAgeMs) {
        this.prevPoints.delete(key);
      }
    }

    return events;
  }
}

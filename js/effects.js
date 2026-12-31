/**
 * Stage 4 visual effects optimized for smooth 30–60+ fps on Canvas 2D:
 * - Colored fading fingertip trails (stored in normalized mirrored video space)
 * - Thin expanding ripple ring at each pluck
 * - Tiny glowing sparks biased along the swipe direction with gentle drag
 *
 * Uses capped pools and avoids shadowBlur inside per-particle loops.
 */

export const EFFECTS_CONFIG = Object.freeze({
  trailMaxPoints: 14,
  trailMaxAgeMs: 380,
  trailMaxGapMs: 120,
  trailMaxJumpNorm: 0.28,
  maxRipples: 16,
  rippleDurationMs: 560,
  maxSparks: 140,
});

export class EffectsManager {
  constructor() {
    /** Map<"slotId:tipIndex", { color: string, points: Array<{x: number, y: number, timestampMs: number}> }> */
    this.trails = new Map();
    this.ripples = [];
    this.sparks = [];
  }

  reset() {
    this.trails.clear();
    this.ripples.length = 0;
    this.sparks.length = 0;
  }

  /**
   * Append current tracked fingertip positions into fading trail buffers.
   *
   * @param {Array<{id: number, points: Array<{index: number, color: string, x: number, y: number}>}>} trackedHands
   * @param {number} timestampMs
   */
  recordTrails(trackedHands, timestampMs) {
    const activeKeys = new Set();

    for (const hand of trackedHands ?? []) {
      for (const tip of hand.points ?? []) {
        const key = `${hand.id}:${tip.index}`;
        activeKeys.add(key);

        let entry = this.trails.get(key);
        if (!entry) {
          entry = { color: tip.color, points: [] };
          this.trails.set(key, entry);
        }

        const pts = entry.points;
        const last = pts.length > 0 ? pts[pts.length - 1] : null;

        if (last) {
          const dt = timestampMs - last.timestampMs;
          const jump = Math.hypot(tip.x - last.x, tip.y - last.y);
          if (dt > EFFECTS_CONFIG.trailMaxGapMs || jump > EFFECTS_CONFIG.trailMaxJumpNorm) {
            pts.length = 0;
          } else if (jump < 0.0018 && dt < 20) {
            // Skip duplicate stationary samples so resting dots don't compress trail length.
            continue;
          }
        }

        pts.push({ x: tip.x, y: tip.y, timestampMs });
        if (pts.length > EFFECTS_CONFIG.trailMaxPoints) {
          pts.shift();
        }
      }
    }

    // Prune expired points across all trails (including hands that just left view).
    const cutoff = timestampMs - EFFECTS_CONFIG.trailMaxAgeMs;
    for (const [key, entry] of this.trails) {
      const pts = entry.points;
      let firstValid = 0;
      while (firstValid < pts.length && pts[firstValid].timestampMs < cutoff) {
        firstValid += 1;
      }
      if (firstValid > 0) {
        pts.splice(0, firstValid);
      }
      if (pts.length === 0 && !activeKeys.has(key)) {
        this.trails.delete(key);
      }
    }
  }

  /**
   * Spawn a thin expanding ripple ring and tiny glowing sparks at a pluck point.
   *
   * @param {object} event Pluck event from PluckDetector.
   * @param {number} timestampMs
   * @param {number} [viewWidth=1280]
   * @param {number} [viewHeight=720]
   */
  spawnPluck(event, timestampMs, viewWidth = 1280, viewHeight = 720) {
    const str = event.string;
    const u = event.pluckU ?? 0.5;
    const originNorm = {
      x: str.a.x + (str.b.x - str.a.x) * u,
      y: str.a.y + (str.b.y - str.a.y) * u,
    };
    const velocity = Math.min(1, Math.max(0.2, event.velocity ?? 0.6));
    const direction = event.direction >= 0 ? 1 : -1;

    // 1. Expanding thin ripple ring
    if (this.ripples.length >= EFFECTS_CONFIG.maxRipples) {
      this.ripples.shift();
    }
    this.ripples.push({
      x: originNorm.x,
      y: originNorm.y,
      color: str.color,
      velocity,
      createdAtMs: timestampMs,
      durationMs: EFFECTS_CONFIG.rippleDurationMs,
    });

    // 2. Tiny glowing sparks biased along the string's normal in the swipe direction
    const stringDx = (str.b.x - str.a.x) * viewWidth;
    const stringDy = (str.b.y - str.a.y) * viewHeight;
    const sLen = Math.hypot(stringDx, stringDy) || 1;
    const nx = (-stringDy / sLen) * direction;
    const ny = (stringDx / sLen) * direction;
    const baseAngle = Math.atan2(ny, nx);

    const sparkCount = Math.round(7 + velocity * 9); // 9..16 tiny sparks
    const refHeight = Math.max(360, viewHeight);

    for (let i = 0; i < sparkCount; i += 1) {
      if (this.sparks.length >= EFFECTS_CONFIG.maxSparks) {
        this.sparks.shift();
      }
      // Spread mostly forward along swipe normal with a couple drifting backward
      const isBackScatter = i % 5 === 0;
      const spread = (Math.random() - 0.5) * (isBackScatter ? 1.5 : 1.9);
      const angle = baseAngle + (isBackScatter ? Math.PI : 0) + spread;
      const speedPx = (48 + Math.random() * 145) * (0.55 + velocity * 0.78);
      const speedNormY = speedPx / refHeight;
      const aspect = Math.max(0.35, viewWidth / refHeight);

      this.sparks.push({
        x: originNorm.x,
        y: originNorm.y,
        vx: (Math.cos(angle) * speedNormY) / aspect,
        vy: Math.sin(angle) * speedNormY,
        size: 1.2 + Math.random() * 1.9,
        lifeSec: 0.36 + Math.random() * 0.34,
        ageSec: 0,
        color: str.color,
        whiteTint: Math.random() > 0.55,
      });
    }
  }

  /**
   * Advance spark physics and remove expired ripples/sparks.
   * @param {number} dtSec Elapsed seconds since last render frame.
   * @param {number} timestampMs
   */
  step(dtSec, timestampMs) {
    const dt = Math.min(0.06, Math.max(0, dtSec));

    // Compact expired ripples in place
    let writeRipple = 0;
    for (let i = 0; i < this.ripples.length; i += 1) {
      const r = this.ripples[i];
      if (timestampMs - r.createdAtMs < r.durationMs) {
        this.ripples[writeRipple] = r;
        writeRipple += 1;
      }
    }
    this.ripples.length = writeRipple;

    // Advance & compact sparks in place
    const drag = Math.exp(-dt * 4.0);
    const gentleDriftY = 0.055 * dt; // Subtle airy drift downward
    let writeSpark = 0;

    for (let i = 0; i < this.sparks.length; i += 1) {
      const s = this.sparks[i];
      s.ageSec += dt;
      if (s.ageSec >= s.lifeSec) continue;

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= drag;
      s.vy = s.vy * drag + gentleDriftY;

      this.sparks[writeSpark] = s;
      writeSpark += 1;
    }
    this.sparks.length = writeSpark;
  }
}

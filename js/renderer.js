/**
 * Canvas 2D HiDPI renderer for Air Harp (Stages 1–4):
 * - Soft luminous glow aesthetic with balanced additive compositing
 * - Colored fading fingertip trails
 * - Fixed & live E-major strings (cyan short -> violet long), round glowing ends, serif italic labels
 * - Damped standing-wave vibration, pluck flash halo, thin ripple rings, and tiny glowing sparks
 */
import { FINGERTIPS, RENDER_CONFIG } from "./config.js";
import { computeCoverTransform, mapPointToCanvas } from "./coords.js";
import { EFFECTS_CONFIG } from "./effects.js";
import { hsla } from "./strings.js";

const WAVE_SEGMENTS = 32;
const VIBRATION_MAX_SEC = 2.0;

function hexToRgba(hex, alpha) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function buildGlowSprite(color, sizePx) {
  const sprite = document.createElement("canvas");
  sprite.width = sizePx;
  sprite.height = sizePx;
  const sctx = sprite.getContext("2d");
  const c = sizePx / 2;

  // Soft wide halo tuned to blend delicately without clipping
  const outer = sctx.createRadialGradient(c, c, 0, c, c, c);
  outer.addColorStop(0.0, hexToRgba(color, 0.88));
  outer.addColorStop(0.18, hexToRgba(color, 0.62));
  outer.addColorStop(0.42, hexToRgba(color, 0.24));
  outer.addColorStop(0.72, hexToRgba(color, 0.06));
  outer.addColorStop(1.0, hexToRgba(color, 0));
  sctx.fillStyle = outer;
  sctx.fillRect(0, 0, sizePx, sizePx);

  const coreRadius = sizePx / (RENDER_CONFIG.glowScale * 2);
  const core = sctx.createRadialGradient(c, c, 0, c, c, coreRadius * 1.45);
  core.addColorStop(0.0, "rgba(255, 255, 255, 0.96)");
  core.addColorStop(0.44, "rgba(255, 255, 255, 0.8)");
  core.addColorStop(0.8, hexToRgba(color, 0.92));
  core.addColorStop(1.0, hexToRgba(color, 0));
  sctx.fillStyle = core;
  sctx.beginPath();
  sctx.arc(c, c, coreRadius * 1.45, 0, Math.PI * 2);
  sctx.fill();

  return sprite;
}

function drawGlowingEnd(ctx, x, y, color, radius, flash = 0) {
  const bloom = 1 + flash * 0.6;
  const outerR = radius * 4.0 * bloom;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, outerR);
  grad.addColorStop(0.0, "rgba(255, 255, 255, 0.96)");
  grad.addColorStop(0.18, hsla(color, Math.min(1, 0.86 + flash * 0.14)));
  grad.addColorStop(0.42, hsla(color, Math.min(1, 0.36 + flash * 0.24)));
  grad.addColorStop(0.75, hsla(color, 0.08 + flash * 0.08));
  grad.addColorStop(1.0, hsla(color, 0));

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, outerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
  ctx.beginPath();
  ctx.arc(x, y, radius * (0.58 + flash * 0.18), 0, Math.PI * 2);
  ctx.fill();
}

function drawPluckSparkle(ctx, x, y, color, flash, scaleFactor) {
  if (flash <= 0.04) return;
  const radius = (14 + 26 * flash) * scaleFactor;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0.0, `rgba(255, 255, 255, ${0.8 * flash})`);
  grad.addColorStop(0.3, hsla(color, 0.48 * flash));
  grad.addColorStop(1.0, hsla(color, 0));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawRipples(ctx, ripples, transform, scaleFactor, nowMs) {
  if (!ripples || ripples.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (const r of ripples) {
    const progress = (nowMs - r.createdAtMs) / r.durationMs;
    if (progress < 0 || progress >= 1) continue;

    // Smooth ease-out cubic expansion
    const eased = 1 - Math.pow(1 - progress, 3);
    const fade = Math.pow(1 - progress, 1.65);
    const pos = mapPointToCanvas(r, transform, false);
    const maxRadius = (54 + 46 * r.velocity) * scaleFactor;
    const radius = 6 * scaleFactor + eased * maxRadius;

    // Whisper-soft outer glow ring
    ctx.strokeStyle = hsla(r.color, 0.24 * fade);
    ctx.lineWidth = (4.8 - 2.6 * eased) * scaleFactor;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Crisp thin primary ripple ring
    ctx.strokeStyle = hsla({ ...r.color, l: Math.min(92, r.color.l + 18) }, 0.78 * fade);
    ctx.lineWidth = Math.max(0.65, (1.55 - 0.85 * eased) * scaleFactor);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawTrails(ctx, trails, transform, scaleFactor, nowMs) {
  if (!trails || trails.size === 0) return;

  const maxAge = EFFECTS_CONFIG.trailMaxAgeMs;
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";

  for (const entry of trails.values()) {
    const pts = entry.points;
    if (pts.length < 2) continue;

    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const ageMs = nowMs - curr.timestampMs;
      if (ageMs >= maxAge) continue;

      const life = Math.max(0, 1 - ageMs / maxAge);
      const posFactor = i / (pts.length - 1);
      const alpha = life * life * posFactor;
      if (alpha <= 0.02) continue;

      const p1 = mapPointToCanvas(prev, transform, false);
      const p2 = mapPointToCanvas(curr, transform, false);

      // Soft colored outer ribbon
      ctx.strokeStyle = hexToRgba(entry.color, alpha * 0.24);
      ctx.lineWidth = (1.5 + 8.5 * posFactor * life) * scaleFactor;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      // Delicate bright core streak
      ctx.strokeStyle = hexToRgba(entry.color, alpha * 0.62);
      ctx.lineWidth = Math.max(0.8, 2.8 * posFactor * life * scaleFactor);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawSparks(ctx, sparks, transform, scaleFactor) {
  if (!sparks || sparks.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";

  for (const s of sparks) {
    const t = s.ageSec / s.lifeSec;
    if (t >= 1) continue;

    const fade = Math.pow(1 - t, 1.5);
    const pos = mapPointToCanvas(s, transform, false);
    const radius = s.size * scaleFactor * (1 - t * 0.35);

    // Subtle velocity micro-streak for airy motion feel
    const tailScale = 0.028;
    const tail = mapPointToCanvas(
      { x: s.x - s.vx * tailScale, y: s.y - s.vy * tailScale },
      transform,
      false,
    );

    ctx.strokeStyle = s.whiteTint
      ? `rgba(255, 255, 255, ${0.42 * fade})`
      : hsla(s.color, 0.52 * fade);
    ctx.lineWidth = Math.max(0.7, radius * 0.9);
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();

    // Soft halo dot (fast arc fill, no expensive shadowBlur)
    ctx.fillStyle = hsla(s.color, 0.34 * fade);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = s.whiteTint
      ? `rgba(255, 255, 255, ${0.92 * fade})`
      : hsla({ ...s.color, l: Math.min(92, s.color.l + 22) }, 0.9 * fade);
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function traceStringPath(ctx, p1, p2, dx, dy, len, vibState) {
  ctx.beginPath();
  if (!vibState) {
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    return;
  }

  const nx = -dy / len;
  const ny = dx / len;
  const { ageSec, amp, dir, omega } = vibState;
  const env1 = Math.exp(-ageSec * 3.1);
  const env2 = Math.exp(-ageSec * 5.2);
  const env3 = Math.exp(-ageSec * 7.4);

  const cos1 = Math.cos(omega * ageSec) * env1;
  const sin2 = Math.sin(omega * 2.0 * ageSec + 0.35) * 0.26 * env2;
  const cos3 = Math.cos(omega * 3.0 * ageSec) * 0.12 * env3;

  ctx.moveTo(p1.x, p1.y);
  for (let i = 1; i < WAVE_SEGMENTS; i += 1) {
    const u = i / WAVE_SEGMENTS;
    const disp =
      dir *
      amp *
      (Math.sin(Math.PI * u) * cos1 +
        Math.sin(Math.PI * 2 * u) * sin2 +
        Math.sin(Math.PI * 3 * u) * cos3);
    ctx.lineTo(p1.x + dx * u + nx * disp, p1.y + dy * u + ny * disp);
  }
  ctx.lineTo(p2.x, p2.y);
}

function drawString(ctx, stringData, transform, scaleFactor, nowMs) {
  const p1 = mapPointToCanvas(stringData.a, transform, false);
  const p2 = mapPointToCanvas(stringData.b, transform, false);
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;

  const isLive = Boolean(stringData.isLive);
  const color = stringData.color;

  let vibState = null;
  let flash = 0;
  let pluckPosPx = null;

  if (!isLive && typeof stringData.lastPluckedMs === "number" && stringData.lastPluckedMs > -Infinity) {
    const ageSec = (nowMs - stringData.lastPluckedMs) / 1000;
    if (ageSec >= 0 && ageSec < VIBRATION_MAX_SEC) {
      const velocity = stringData.pluckVelocity || 0.5;
      const visHz = 9 + (1 - (stringData.lengthT ?? 0.5)) * 6;
      const amp = (8 + 18 * velocity) * scaleFactor;
      vibState = {
        ageSec,
        amp,
        dir: stringData.pluckDir || 1,
        omega: visHz * Math.PI * 2,
      };
      flash = Math.exp(-ageSec * 8.5);
      const u = stringData.pluckU ?? 0.5;
      pluckPosPx = { x: p1.x + dx * u, y: p1.y + dy * u };
    }
  }

  const alphaBoost = isLive ? 1 : 0.88 + flash * 0.12;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Soft wide outer glow
  ctx.strokeStyle = hsla(color, (isLive ? 0.2 : 0.14 + flash * 0.3) * alphaBoost);
  ctx.lineWidth = (isLive ? 20 : 14 + flash * 16) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  // Mid atmospheric glow
  ctx.strokeStyle = hsla(color, (isLive ? 0.5 : 0.4 + flash * 0.4) * alphaBoost);
  ctx.lineWidth = (isLive ? 6.4 : 4.8 + flash * 5.0) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  // Crisp inner filament
  ctx.strokeStyle =
    isLive || flash > 0.15
      ? `rgba(255, 255, 255, ${Math.min(1, 0.9 + flash * 0.1)})`
      : "rgba(245, 250, 255, 0.86)";
  ctx.lineWidth = (isLive ? 2.0 : 1.55 + flash * 1.4) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  if (pluckPosPx && flash > 0.04) {
    drawPluckSparkle(ctx, pluckPosPx.x, pluckPosPx.y, color, flash, scaleFactor);
  }

  const endRadius = (isLive ? 7.4 : 5.6) * scaleFactor;
  drawGlowingEnd(ctx, p1.x, p1.y, color, endRadius, flash);
  drawGlowingEnd(ctx, p2.x, p2.y, color, endRadius, flash);
  ctx.restore();

  // Small serif italic note label centered just above the midpoint, always upright
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  let angle = Math.atan2(dy, dx);
  if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
    angle += Math.PI;
  }

  const labelOffset = (isLive ? 18 : 15 + flash * 4) * scaleFactor;
  const fontSize = Math.round((isLive ? 16 : 14 + flash * 2) * scaleFactor);

  ctx.save();
  ctx.translate(midX, midY);
  ctx.rotate(angle);
  ctx.font = `italic 500 ${fontSize}px "Cormorant Garamond", Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(8, 10, 14, 0.86)";
  ctx.shadowBlur = 7 + flash * 5;
  ctx.fillStyle =
    isLive || flash > 0.2
      ? `rgba(255, 255, 255, ${0.9 + flash * 0.1})`
      : hsla({ ...color, l: Math.min(92, color.l + 20) }, 0.9);
  ctx.fillText(stringData.note, 0, -labelOffset);
  ctx.restore();
}

export class FingertipRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.viewWidth = 0;
    this.viewHeight = 0;
    this.dpr = 1;
    this.sprites = new Map();

    for (const tip of FINGERTIPS) {
      this.sprites.set(tip.color, buildGlowSprite(tip.color, 128));
    }

    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width || window.innerWidth);
    const height = Math.max(1, rect.height || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (width === this.viewWidth && height === this.viewHeight && dpr === this.dpr) {
      return;
    }

    this.viewWidth = width;
    this.viewHeight = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear() {
    this.ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);
  }

  projectPoint(point, videoWidth, videoHeight) {
    const transform = computeCoverTransform(
      this.viewWidth,
      this.viewHeight,
      videoWidth,
      videoHeight,
    );
    if (!transform) return { x: 0, y: 0 };
    return mapPointToCanvas(point, transform, false);
  }

  render(
    hands,
    fixedStrings,
    liveString,
    effects,
    videoWidth,
    videoHeight,
    nowMs = performance.now(),
  ) {
    this.resize();
    this.clear();

    const transform = computeCoverTransform(
      this.viewWidth,
      this.viewHeight,
      videoWidth,
      videoHeight,
    );
    if (!transform) return;

    const minDim = Math.min(this.viewWidth, this.viewHeight);
    const scaleFactor = Math.min(1.32, Math.max(0.85, minDim / 760));
    const ctx = this.ctx;

    // 1. Fixed strings (with damped wave vibration & flash)
    if (fixedStrings && fixedStrings.length > 0) {
      for (const s of fixedStrings) {
        drawString(ctx, s, transform, scaleFactor, nowMs);
      }
    }

    // 2. Live string stretched between both pinched hands
    if (liveString) {
      drawString(ctx, liveString, transform, scaleFactor, nowMs);
    }

    // 3. Thin expanding ripple rings at each pluck
    if (effects) {
      drawRipples(ctx, effects.ripples, transform, scaleFactor, nowMs);
      // 4. Colored fading fingertip trails
      drawTrails(ctx, effects.trails, transform, scaleFactor, nowMs);
      // 5. Tiny glowing pluck sparks
      drawSparks(ctx, effects.sparks, transform, scaleFactor);
    }

    // 6. Luminous fingertip dots on top so they lead each colored trail cleanly
    if (hands && hands.length > 0) {
      const drawSize = RENDER_CONFIG.baseDotRadius * scaleFactor * RENDER_CONFIG.glowScale * 2;
      const half = drawSize / 2;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      for (const hand of hands) {
        if (hand.opacity <= 0.01) continue;
        ctx.globalAlpha = hand.opacity;

        for (const point of hand.points) {
          const sprite = this.sprites.get(point.color);
          if (!sprite) continue;
          const pos = mapPointToCanvas(point, transform, false);
          ctx.drawImage(sprite, pos.x - half, pos.y - half, drawSize, drawSize);
        }

        if (hand.pinched && hand.pinchPoint && !liveString) {
          const pp = mapPointToCanvas(hand.pinchPoint, transform, false);
          ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
          ctx.lineWidth = 1.4 * scaleFactor;
          ctx.beginPath();
          ctx.arc(pp.x, pp.y, 11 * scaleFactor, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      ctx.restore();
    }
  }
}

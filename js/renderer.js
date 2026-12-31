/**
 * Canvas 2D HiDPI renderer for Air Harp (Free Play + Learn the Song):
 * - Soft luminous glow aesthetic with balanced additive compositing
 * - Colored fading fingertip trails
 * - Fixed & live E-major strings (cyan short -> violet long), round glowing ends, serif italic labels
 * - Damped standing-wave vibration, pluck flash halo, thin ripple rings, and tiny glowing sparks
 * - Learn mode overlays: dotted ghost target strings, magnetic snap highlight, target pulse, and traveling timing lights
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

function drawGlowingEnd(ctx, x, y, color, radius, flash = 0, dim = 1) {
  const bloom = 1 + flash * 0.6;
  const outerR = radius * 4.0 * bloom;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, outerR);
  grad.addColorStop(0.0, `rgba(255, 255, 255, ${0.96 * dim})`);
  grad.addColorStop(0.18, hsla(color, Math.min(1, 0.86 + flash * 0.14) * dim));
  grad.addColorStop(0.42, hsla(color, Math.min(1, 0.36 + flash * 0.24) * dim));
  grad.addColorStop(0.75, hsla(color, (0.08 + flash * 0.08) * dim));
  grad.addColorStop(1.0, hsla(color, 0));

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, outerR, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = `rgba(255, 255, 255, ${0.95 * dim})`;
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

function drawGhostTarget(ctx, target, isNearSnap, transform, scaleFactor, nowMs) {
  if (!target) return;

  const p1 = mapPointToCanvas(target.a, transform, false);
  const p2 = mapPointToCanvas(target.b, transform, false);
  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.0045);
  const color = target.color;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";

  // Soft wide backing glow when magnetic snap engages
  if (isNearSnap) {
    ctx.strokeStyle = hsla(color, 0.34);
    ctx.lineWidth = 22 * scaleFactor;
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // Dotted ghost filament
  ctx.setLineDash([6 * scaleFactor, 9 * scaleFactor]);
  ctx.lineDashOffset = -(nowMs * 0.018);
  ctx.strokeStyle = isNearSnap
    ? "rgba(255, 255, 255, 0.96)"
    : hsla({ ...color, l: Math.min(90, color.l + 14) }, 0.55 + pulse * 0.3);
  ctx.lineWidth = (isNearSnap ? 3.2 : 2.2) * scaleFactor;
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.stroke();

  // Dotted target anchor circles at both ends
  const endR = (isNearSnap ? 14 : 11 + pulse * 2.5) * scaleFactor;
  ctx.setLineDash([3.5 * scaleFactor, 4 * scaleFactor]);
  ctx.lineWidth = (isNearSnap ? 2.2 : 1.6) * scaleFactor;
  ctx.strokeStyle = isNearSnap ? "rgba(255, 255, 255, 0.95)" : hsla(color, 0.72 + pulse * 0.22);

  for (const pt of [p1, p2]) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, endR, 0, Math.PI * 2);
    ctx.stroke();

    const halo = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, endR * 1.9);
    halo.addColorStop(0.0, hsla(color, isNearSnap ? 0.52 : 0.22 + pulse * 0.1));
    halo.addColorStop(1.0, hsla(color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, endR * 1.9, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.setLineDash([]);
  ctx.restore();

  // Note label above ghost
  const fontSize = Math.round(19 * scaleFactor);
  ctx.save();
  ctx.font = `italic 600 ${fontSize}px "Cormorant Garamond", Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(8, 10, 14, 0.9)";
  ctx.shadowBlur = 10;
  ctx.fillStyle = isNearSnap ? "rgba(255, 255, 255, 1)" : hsla({ ...color, l: Math.min(94, color.l + 20) }, 0.96);
  ctx.fillText(isNearSnap ? `${target.note} · Release` : target.note, midX, midY - 22 * scaleFactor);
  ctx.restore();
}

function drawTravelingLights(ctx, lights, fixedStrings, transform, scaleFactor, viewHeight) {
  if (!lights || lights.length === 0 || !fixedStrings || fixedStrings.length === 0) return;

  const stringByNote = new Map(fixedStrings.map((s) => [s.note, s]));

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (const light of lights) {
    const str = stringByNote.get(light.note);
    if (!str) continue;

    const p1 = mapPointToCanvas(str.a, transform, false);
    const p2 = mapPointToCanvas(str.b, transform, false);
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;

    const startOffsetX = (light.hand === "right" ? 56 : -56) * scaleFactor;
    const startY = Math.max(24, midY - Math.min(230 * scaleFactor, viewHeight * 0.32));
    const ctrlX = midX + startOffsetX * 0.72;
    const ctrlY = (startY + midY) * 0.48;

    const rawP = Math.max(0, Math.min(1, light.progress));
    // Gentle ease-in-out timing curve arriving cleanly at the midpoint on the beat
    const t = rawP < 0.5 ? 2 * rawP * rawP : 1 - Math.pow(-2 * rawP + 2, 2) / 2;

    const inv = 1 - t;
    const orbX = inv * inv * (midX + startOffsetX) + 2 * inv * t * ctrlX + t * t * midX;
    const orbY = inv * inv * startY + 2 * inv * t * ctrlY + t * t * midY;

    const alpha = light.progress > 1 ? Math.max(0, 1 - (light.progress - 1) / 0.14) : Math.min(1, 0.3 + rawP * 0.7);
    const color = str.color;

    // Subtle trailing comet tail along the curve
    if (rawP > 0.03) {
      ctx.lineCap = "round";
      const trailSteps = 8;
      for (let i = 0; i < trailSteps; i += 1) {
        const t0 = Math.max(0, t - (i + 1) * 0.035);
        const t1 = Math.max(0, t - i * 0.035);
        const i0 = 1 - t0;
        const i1 = 1 - t1;
        const x0 = i0 * i0 * (midX + startOffsetX) + 2 * i0 * t0 * ctrlX + t0 * t0 * midX;
        const y0 = i0 * i0 * startY + 2 * i0 * t0 * ctrlY + t0 * t0 * midY;
        const x1 = i1 * i1 * (midX + startOffsetX) + 2 * i1 * t1 * ctrlX + t1 * t1 * midX;
        const y1 = i1 * i1 * startY + 2 * i1 * t1 * ctrlY + t1 * t1 * midY;
        const segAlpha = (1 - i / trailSteps) * 0.45 * alpha;
        ctx.strokeStyle = hsla(color, segAlpha);
        ctx.lineWidth = Math.max(1, (1 - i / trailSteps) * 5.2 * scaleFactor);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }

    // Shrinking target beat ring converging on the string midpoint
    if (rawP > 0.35 && light.progress <= 1.04) {
      const ringProgress = Math.min(1, (rawP - 0.35) / 0.65);
      const ringRadius = (46 - 38 * ringProgress) * scaleFactor;
      ctx.strokeStyle = hsla({ ...color, l: Math.min(92, color.l + 18) }, (0.25 + ringProgress * 0.6) * alpha);
      ctx.lineWidth = (1.1 + ringProgress * 0.9) * scaleFactor;
      ctx.beginPath();
      ctx.arc(midX, midY, Math.max(6, ringRadius), 0, Math.PI * 2);
      ctx.stroke();
    }

    // Glowing traveling orb
    const orbOuterR = (light.isNext ? 26 : 19) * scaleFactor;
    const grad = ctx.createRadialGradient(orbX, orbY, 0, orbX, orbY, orbOuterR);
    grad.addColorStop(0.0, `rgba(255, 255, 255, ${0.98 * alpha})`);
    grad.addColorStop(0.24, hsla(color, 0.85 * alpha));
    grad.addColorStop(0.62, hsla(color, 0.24 * alpha));
    grad.addColorStop(1.0, hsla(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbOuterR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = `rgba(255, 255, 255, ${0.98 * alpha})`;
    ctx.beginPath();
    ctx.arc(orbX, orbY, (light.isNext ? 5.2 : 3.8) * scaleFactor, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawRipples(ctx, ripples, transform, scaleFactor, nowMs) {
  if (!ripples || ripples.length === 0) return;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (const r of ripples) {
    const progress = (nowMs - r.createdAtMs) / r.durationMs;
    if (progress < 0 || progress >= 1) continue;

    const eased = 1 - Math.pow(1 - progress, 3);
    const fade = Math.pow(1 - progress, 1.65);
    const pos = mapPointToCanvas(r, transform, false);
    const maxRadius = (54 + 46 * r.velocity) * scaleFactor;
    const radius = 6 * scaleFactor + eased * maxRadius;

    ctx.strokeStyle = hsla(r.color, 0.24 * fade);
    ctx.lineWidth = (4.8 - 2.6 * eased) * scaleFactor;
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    ctx.stroke();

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

      ctx.strokeStyle = hexToRgba(entry.color, alpha * 0.24);
      ctx.lineWidth = (1.5 + 8.5 * posFactor * life) * scaleFactor;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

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

function drawString(ctx, stringData, transform, scaleFactor, nowMs, { highlighted = false, dimmed = false } = {}) {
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

  const targetPulse = highlighted ? 0.5 + 0.5 * Math.sin(nowMs * 0.006) : 0;
  const effectiveFlash = Math.min(1, flash + (highlighted ? 0.25 + targetPulse * 0.35 : 0));
  const dimFactor = dimmed && flash < 0.05 ? 0.5 : 1;
  const alphaBoost = (isLive ? 1 : 0.88 + effectiveFlash * 0.12) * dimFactor;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  ctx.strokeStyle = hsla(color, (isLive ? 0.2 : 0.14 + effectiveFlash * 0.34) * alphaBoost);
  ctx.lineWidth = (isLive ? 20 : 14 + effectiveFlash * 20) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  ctx.strokeStyle = hsla(color, (isLive ? 0.5 : 0.4 + effectiveFlash * 0.44) * alphaBoost);
  ctx.lineWidth = (isLive ? 6.4 : 4.8 + effectiveFlash * 5.6) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  ctx.strokeStyle =
    isLive || effectiveFlash > 0.15
      ? `rgba(255, 255, 255, ${Math.min(1, (0.9 + effectiveFlash * 0.1) * dimFactor)})`
      : `rgba(245, 250, 255, ${0.86 * dimFactor})`;
  ctx.lineWidth = (isLive ? 2.0 : 1.55 + effectiveFlash * 1.4) * scaleFactor;
  traceStringPath(ctx, p1, p2, dx, dy, len, vibState);
  ctx.stroke();

  if (pluckPosPx && flash > 0.04) {
    drawPluckSparkle(ctx, pluckPosPx.x, pluckPosPx.y, color, flash, scaleFactor);
  }

  const endRadius = (isLive ? 7.4 : 5.6) * scaleFactor;
  drawGlowingEnd(ctx, p1.x, p1.y, color, endRadius, effectiveFlash, dimFactor);
  drawGlowingEnd(ctx, p2.x, p2.y, color, endRadius, effectiveFlash, dimFactor);
  ctx.restore();

  const midX = (p1.x + p2.x) / 2;
  const midY = (p1.y + p2.y) / 2;
  let angle = Math.atan2(dy, dx);
  if (angle > Math.PI / 2 || angle < -Math.PI / 2) {
    angle += Math.PI;
  }

  const labelOffset = (isLive ? 18 : 15 + effectiveFlash * 4) * scaleFactor;
  const fontSize = Math.round((isLive || highlighted ? 17 : 14 + flash * 2) * scaleFactor);

  ctx.save();
  ctx.translate(midX, midY);
  ctx.rotate(angle);
  ctx.font = `italic ${highlighted ? 600 : 500} ${fontSize}px "Cormorant Garamond", Georgia, "Times New Roman", serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(8, 10, 14, 0.88)";
  ctx.shadowBlur = 7 + effectiveFlash * 6;
  ctx.fillStyle =
    isLive || highlighted || flash > 0.2
      ? `rgba(255, 255, 255, ${0.92 + effectiveFlash * 0.08})`
      : hsla({ ...color, l: Math.min(92, color.l + 20) }, 0.9 * dimFactor);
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

  getTransform(videoWidth, videoHeight) {
    return computeCoverTransform(this.viewWidth, this.viewHeight, videoWidth, videoHeight);
  }

  projectPoint(point, videoWidth, videoHeight) {
    const transform = this.getTransform(videoWidth, videoHeight);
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
    learnOverlay = null,
  ) {
    this.resize();
    this.clear();

    const transform = this.getTransform(videoWidth, videoHeight);
    if (!transform) return;

    const minDim = Math.min(this.viewWidth, this.viewHeight);
    const scaleFactor = Math.min(1.32, Math.max(0.85, minDim / 760));
    const ctx = this.ctx;
    const highlightedNote = learnOverlay?.highlightedNote ?? null;

    // 1. Fixed strings (with optional Learn target pulse & dimming of non-targets)
    if (fixedStrings && fixedStrings.length > 0) {
      for (const s of fixedStrings) {
        const isTarget = Boolean(highlightedNote && s.note === highlightedNote);
        const isDimmed = Boolean(highlightedNote && s.note !== highlightedNote);
        drawString(ctx, s, transform, scaleFactor, nowMs, {
          highlighted: isTarget,
          dimmed: isDimmed,
        });
      }
    }

    // 2. Dotted ghost target string during Learn Setup
    if (learnOverlay?.ghostTarget) {
      drawGhostTarget(
        ctx,
        learnOverlay.ghostTarget,
        Boolean(learnOverlay.ghostNearSnap),
        transform,
        scaleFactor,
        nowMs,
      );
    }

    // 3. Live string stretched between both pinched hands
    if (liveString) {
      drawString(ctx, liveString, transform, scaleFactor, nowMs);
    }

    // 4. Traveling light timing cues during Play
    if (learnOverlay?.travelingLights?.length) {
      drawTravelingLights(
        ctx,
        learnOverlay.travelingLights,
        fixedStrings,
        transform,
        scaleFactor,
        this.viewHeight,
      );
    }

    // 5. Thin expanding ripple rings, fading trails, and sparks
    if (effects) {
      drawRipples(ctx, effects.ripples, transform, scaleFactor, nowMs);
      drawTrails(ctx, effects.trails, transform, scaleFactor, nowMs);
      drawSparks(ctx, effects.sparks, transform, scaleFactor);
    }

    // 6. Luminous fingertip dots on top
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

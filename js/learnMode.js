/**
 * "Learn the song" mode state machine (Setup -> Learn -> Play -> Score).
 * Pure logic separated from DOM/Canvas so all transitions, snapping, and scoring
 * can be verified directly in Node.
 */
import { mapPointToCanvas, unprojectCanvasToNorm } from "./coords.js";
import { E_MAJOR_NOTES, getNoteColor, getNoteLengthT } from "./strings.js";
import { DEFAULT_LAYOUT, getDefaultSong, resolveSongSteps } from "./songs.js";

export const LEARN_CONFIG = Object.freeze({
  /** Maximum endpoint/midpoint tolerance ratio (of min viewport dim) for magnetic snapping. */
  snapRadiusRatio: 0.12,
  minSnapRadiusPx: 58,
  /** Brief pause after completing Learn before starting timed Play. */
  learnCompleteDelayMs: 780,
  /** Lead time before the first note in Play so the first traveling light glides smoothly in. */
  playLeadInMs: 1350,
  /** Timing windows for Play scoring (ms relative to beat time). */
  perfectWindowMs: 200,
  goodWindowMs: 480,
  /** Feedback message display duration (ms). */
  feedbackDurationMs: 1200,
});

/**
 * Compute pixel-balanced 8-string target geometry for the current viewport and video transform.
 * Left column (top -> bottom):  E6, D#6, C#6, A5
 * Right column (top -> bottom): E5, D#5, C#5, G#5
 */
export function buildTargetLayout(layout, viewWidth, viewHeight, transform) {
  const safeLayout = layout ?? DEFAULT_LAYOUT;
  const rows = [0.3, 0.45, 0.6, 0.75];
  const minHalf = viewWidth * 0.115;
  const maxHalf = viewWidth * 0.2;

  return safeLayout.map((item) => {
    const lengthT = getNoteLengthT(item.note);
    const halfWidth = minHalf + lengthT * (maxHalf - minHalf);
    const centerX = item.hand === "right" ? viewWidth * 0.73 : viewWidth * 0.27;
    const y = (rows[item.row] ?? 0.5) * viewHeight;

    const aPx = { x: centerX - halfWidth, y };
    const bPx = { x: centerX + halfWidth, y };
    const aNorm = transform ? unprojectCanvasToNorm(aPx, transform) : { x: aPx.x / Math.max(1, viewWidth), y: aPx.y / Math.max(1, viewHeight) };
    const bNorm = transform ? unprojectCanvasToNorm(bPx, transform) : { x: bPx.x / Math.max(1, viewWidth), y: bPx.y / Math.max(1, viewHeight) };

    const noteIndex = E_MAJOR_NOTES.indexOf(item.note);

    return {
      note: item.note,
      hand: item.hand,
      handLabel: item.hand === "right" ? "Right hand" : "Left hand",
      row: item.row,
      noteIndex: noteIndex >= 0 ? noteIndex : 0,
      lengthT,
      color: getNoteColor(item.note),
      a: aNorm,
      b: bNorm,
    };
  });
}

/**
 * Check whether a user's live pinched segment (liveA, liveB) is close enough to snap
 * to the target ghost string (targetA, targetB), regardless of left/right endpoint order.
 */
export function checkSnapProximity(liveA, liveB, targetA, targetB, viewWidth, viewHeight) {
  const snapRadius = Math.max(
    LEARN_CONFIG.minSnapRadiusPx,
    Math.min(viewWidth, viewHeight) * LEARN_CONFIG.snapRadiusRatio,
  );

  const directDist = Math.max(
    Math.hypot(liveA.x - targetA.x, liveA.y - targetA.y),
    Math.hypot(liveB.x - targetB.x, liveB.y - targetB.y),
  );
  const swappedDist = Math.max(
    Math.hypot(liveA.x - targetB.x, liveA.y - targetB.y),
    Math.hypot(liveB.x - targetA.x, liveB.y - targetA.y),
  );
  const endDist = Math.min(directDist, swappedDist);

  // Also allow forgiving midpoint + vertical alignment snap when pulling close to the ghost
  const liveMidX = (liveA.x + liveB.x) / 2;
  const liveMidY = (liveA.y + liveB.y) / 2;
  const targetMidX = (targetA.x + targetB.x) / 2;
  const targetMidY = (targetA.y + targetB.y) / 2;
  const midDist = Math.hypot(liveMidX - targetMidX, liveMidY - targetMidY);
  const liveLen = Math.hypot(liveB.x - liveA.x, liveB.y - liveA.y);
  const targetLen = Math.hypot(targetB.x - targetA.x, targetB.y - targetA.y);
  const lenRatio = targetLen > 1 ? liveLen / targetLen : 1;

  const snapped =
    endDist <= snapRadius * 1.15 ||
    (midDist <= snapRadius * 0.95 && Math.abs(liveMidY - targetMidY) <= snapRadius * 0.7 && lenRatio >= 0.45 && lenRatio <= 1.75);

  return {
    snapped,
    distancePx: Math.min(endDist, midDist),
    snapRadiusPx: snapRadius,
  };
}

function createFixedStringFromTarget(target, nextId, nowMs) {
  return {
    id: nextId,
    a: { ...target.a },
    b: { ...target.b },
    note: target.note,
    noteIndex: target.noteIndex,
    lengthT: target.lengthT,
    color: target.color,
    isLive: false,
    hand: target.hand,
    createdAtMs: nowMs,
    lastPluckedMs: -Infinity,
    pluckVelocity: 0,
    pluckDir: 1,
    pluckU: 0.5,
  };
}

export class LearnModeController {
  constructor(song = getDefaultSong()) {
    this.phase = "off"; // "off" | "setup" | "learn" | "play" | "score"
    this.song = song;
    this.steps = resolveSongSteps(song);
    this.targets = [];
    this.placedCount = 0;
    this.learnIndex = 0;
    this.learnCompleteAtMs = null;

    // Play state
    this.playStartMs = 0;
    this.playEvents = [];
    this.score = 0;
    this.perfectCount = 0;
    this.goodCount = 0;
    this.missCount = 0;
    this.skippedCount = 0;

    // Short feedback cue
    this.feedbackText = "";
    this.feedbackKind = "neutral"; // "neutral" | "good" | "warn"
    this.feedbackUntilMs = 0;
    this.nextStringId = 1000;
  }

  get isActive() {
    return this.phase !== "off";
  }

  get beatMs() {
    return this.song.beatMs ?? 1350;
  }

  setSong(song) {
    this.song = song;
    this.steps = resolveSongSteps(song);
  }

  _setFeedback(text, kind, nowMs, durationMs = LEARN_CONFIG.feedbackDurationMs) {
    this.feedbackText = text;
    this.feedbackKind = kind;
    this.feedbackUntilMs = nowMs + durationMs;
  }

  _getFeedback(nowMs) {
    if (!this.feedbackText || nowMs > this.feedbackUntilMs) return null;
    return { text: this.feedbackText, kind: this.feedbackKind };
  }

  /**
   * Exit Learn mode back to Free play.
   */
  exit() {
    this.phase = "off";
    this.targets = [];
    this.placedCount = 0;
    this.learnIndex = 0;
    this.learnCompleteAtMs = null;
    this.playEvents = [];
    this.feedbackText = "";
  }

  /**
   * Enter Setup phase: shows dotted ghost strings one at a time.
   * Returns an empty fixedStrings array to start placing from string 1 of 8.
   */
  startSetup(viewWidth, viewHeight, transform, nowMs) {
    this.phase = "setup";
    this.targets = buildTargetLayout(this.song.layout, viewWidth, viewHeight, transform);
    this.placedCount = 0;
    this.learnIndex = 0;
    this.learnCompleteAtMs = null;
    this.playEvents = [];
    this.feedbackText = "";
    return [];
  }

  /**
   * Refresh target positions if window resized while still in Setup (preserves placed strings).
   */
  refreshLayoutIfNeeded(viewWidth, viewHeight, transform) {
    if (!this.isActive || this.targets.length > 0) return;
    this.targets = buildTargetLayout(this.song.layout, viewWidth, viewHeight, transform);
  }

  /**
   * Current dotted ghost target during Setup.
   */
  getCurrentSetupTarget() {
    if (this.phase !== "setup") return null;
    return this.targets[this.placedCount] ?? null;
  }

  /**
   * Place all remaining ghost strings immediately ("Set up for me") and jump into Learn.
   */
  autoSetupAll(existingStrings, nowMs, viewWidth, viewHeight, transform) {
    if (this.targets.length === 0) {
      this.targets = buildTargetLayout(this.song.layout, viewWidth, viewHeight, transform);
    }

    const result = [...(existingStrings ?? [])];
    const placedNotes = new Set(result.map((s) => s.note));
    const added = [];

    for (const target of this.targets) {
      if (placedNotes.has(target.note)) continue;
      const str = createFixedStringFromTarget(target, this.nextStringId++, nowMs);
      result.push(str);
      added.push(str);
      placedNotes.add(target.note);
    }

    this.placedCount = this.targets.length;
    this.startLearn(nowMs);
    return { fixedStrings: result, addedStrings: added };
  }

  /**
   * Check whether a live pinch string is inside the magnetic snap zone of the current Setup target.
   */
  isLiveNearTarget(liveA, liveB, viewWidth, viewHeight, transform) {
    const target = this.getCurrentSetupTarget();
    if (!target) return false;
    const pa = mapPointToCanvas(liveA, transform, false);
    const pb = mapPointToCanvas(liveB, transform, false);
    const ta = mapPointToCanvas(target.a, transform, false);
    const tb = mapPointToCanvas(target.b, transform, false);
    return checkSnapProximity(pa, pb, ta, tb, viewWidth, viewHeight).snapped;
  }

  /**
   * Attempt to snap and commit the current Setup ghost string when the user releases a pinch.
   */
  tryCommitSetupPinch(liveA, liveB, viewWidth, viewHeight, transform, nowMs) {
    const target = this.getCurrentSetupTarget();
    if (!target) return { committed: false, string: null, doneSetup: false };

    const pa = mapPointToCanvas(liveA, transform, false);
    const pb = mapPointToCanvas(liveB, transform, false);
    const ta = mapPointToCanvas(target.a, transform, false);
    const tb = mapPointToCanvas(target.b, transform, false);
    const proximity = checkSnapProximity(pa, pb, ta, tb, viewWidth, viewHeight);

    if (!proximity.snapped) {
      this._setFeedback("Pull closer to the dotted line", "warn", nowMs, 1100);
      return { committed: false, string: null, doneSetup: false };
    }

    const placed = createFixedStringFromTarget(target, this.nextStringId++, nowMs);
    this.placedCount += 1;
    this._setFeedback(`${target.note} locked`, "good", nowMs, 750);

    const doneSetup = this.placedCount >= this.targets.length;
    if (doneSetup) {
      this.startLearn(nowMs);
    }

    return { committed: true, string: placed, doneSetup };
  }

  /**
   * Enter Learn phase: glows the next target string and waits for the correct pluck.
   */
  startLearn(nowMs) {
    this.phase = "learn";
    this.learnIndex = 0;
    this.learnCompleteAtMs = null;
    this.playEvents = [];
    this.feedbackText = "";
    this._setFeedback("Pluck the glowing string", "neutral", nowMs, 1400);
  }

  /**
   * Enter Play phase: notes spaced beatMs (~1.35s) apart with traveling light cues.
   */
  startPlay(nowMs) {
    this.phase = "play";
    this.learnCompleteAtMs = null;
    this.playStartMs = nowMs + LEARN_CONFIG.playLeadInMs;
    this.score = 0;
    this.perfectCount = 0;
    this.goodCount = 0;
    this.missCount = 0;
    this.skippedCount = 0;
    this.feedbackText = "";

    const beatMs = this.beatMs;
    this.playEvents = this.steps.map((step, index) => ({
      index,
      note: step.note,
      hand: step.hand,
      handLabel: step.handLabel,
      beatTimeMs: this.playStartMs + index * beatMs,
      status: "pending", // "pending" | "perfect" | "good" | "miss"
      deltaMs: null,
    }));

    this._setFeedback("Get ready…", "neutral", nowMs, 1100);
  }

  /**
   * Handle a plucked string note in Learn or Play mode.
   * Note: Wrong strings still sound (caller always plays audio).
   */
  handlePluck(note, nowMs) {
    if (this.phase === "learn") {
      if (this.learnCompleteAtMs !== null) {
        return { matched: false };
      }

      const expected = this.steps[this.learnIndex];
      if (!expected) return { matched: false };

      if (note === expected.note) {
        this.learnIndex += 1;
        if (this.learnIndex >= this.steps.length) {
          this.learnCompleteAtMs = nowMs + LEARN_CONFIG.learnCompleteDelayMs;
          this._setFeedback("Nice! Starting play…", "good", nowMs, LEARN_CONFIG.learnCompleteDelayMs);
          return { matched: true, finishedLearn: true, expectedNote: expected.note };
        }
        this._setFeedback("Nice!", "good", nowMs, 550);
        return { matched: true, finishedLearn: false, expectedNote: expected.note };
      }

      this._setFeedback(`Try ${expected.note}`, "warn", nowMs, 950);
      return { matched: false, expectedNote: expected.note };
    }

    if (this.phase === "play") {
      // Find the earliest pending event matching this note within the timing window
      let candidate = null;
      let bestAbs = Infinity;

      for (const ev of this.playEvents) {
        if (ev.status !== "pending") continue;
        if (ev.note !== note) continue;
        const absDelta = Math.abs(nowMs - ev.beatTimeMs);
        if (absDelta <= LEARN_CONFIG.goodWindowMs && absDelta < bestAbs) {
          bestAbs = absDelta;
          candidate = ev;
        }
      }

      if (!candidate) {
        return { matched: false };
      }

      const deltaMs = nowMs - candidate.beatTimeMs;
      candidate.deltaMs = deltaMs;

      if (bestAbs <= LEARN_CONFIG.perfectWindowMs) {
        candidate.status = "perfect";
        this.perfectCount += 1;
        this.score += 100;
        this._setFeedback("Perfect!", "good", nowMs, 580);
        return { matched: true, grade: "perfect", event: candidate };
      }

      candidate.status = "good";
      this.goodCount += 1;
      this.score += 60;
      this._setFeedback("Good", "good", nowMs, 580);
      return { matched: true, grade: "good", event: candidate };
    }

    return { matched: false };
  }

  /**
   * Advance timed transitions (Learn complete -> Play, Play missed notes -> Score).
   */
  tick(nowMs) {
    if (this.phase === "learn" && this.learnCompleteAtMs !== null && nowMs >= this.learnCompleteAtMs) {
      this.startPlay(nowMs);
      return { transitionedTo: "play" };
    }

    if (this.phase === "play") {
      let allResolved = this.playEvents.length > 0;
      for (const ev of this.playEvents) {
        if (ev.status !== "pending") continue;
        if (nowMs > ev.beatTimeMs + LEARN_CONFIG.goodWindowMs) {
          ev.status = "miss";
          this.missCount += 1;
          this._setFeedback("Miss", "warn", nowMs, 460);
        } else {
          allResolved = false;
        }
      }

      if (allResolved) {
        const lastBeat = this.playEvents[this.playEvents.length - 1]?.beatTimeMs ?? nowMs;
        if (nowMs >= lastBeat + LEARN_CONFIG.goodWindowMs + 300) {
          this.phase = "score";
          return { transitionedTo: "score" };
        }
      }
    }

    return { transitionedTo: null };
  }

  /**
   * Skip action tailored to each phase.
   */
  skip(existingStrings, nowMs, viewWidth, viewHeight, transform) {
    if (this.phase === "setup") {
      const target = this.getCurrentSetupTarget();
      if (!target) {
        this.startLearn(nowMs);
        return { action: "learn", addedString: null };
      }
      const placed = createFixedStringFromTarget(target, this.nextStringId++, nowMs);
      this.placedCount += 1;
      const doneSetup = this.placedCount >= this.targets.length;
      if (doneSetup) {
        this.startLearn(nowMs);
      } else {
        this._setFeedback(`Skipped to ${this.targets[this.placedCount].note}`, "neutral", nowMs, 800);
      }
      return { action: doneSetup ? "learn" : "setup", addedString: placed };
    }

    if (this.phase === "learn") {
      this.learnIndex += 1;
      if (this.learnIndex >= this.steps.length) {
        this.startPlay(nowMs);
        return { action: "play" };
      }
      return { action: "learn" };
    }

    if (this.phase === "play") {
      for (const ev of this.playEvents) {
        if (ev.status === "pending") {
          ev.status = "miss";
          this.skippedCount += 1;
        }
      }
      this.phase = "score";
      return { action: "score" };
    }

    return { action: this.phase };
  }

  /**
   * Restart the current phase cleanly.
   */
  restart(nowMs, viewWidth, viewHeight, transform) {
    if (this.phase === "setup") {
      return { action: "setup", fixedStrings: this.startSetup(viewWidth, viewHeight, transform, nowMs) };
    }
    if (this.phase === "learn") {
      this.startLearn(nowMs);
      return { action: "learn" };
    }
    if (this.phase === "play" || this.phase === "score") {
      this.startPlay(nowMs);
      return { action: "play" };
    }
    return { action: this.phase };
  }

  /**
   * Return the active target note string to glow brightly in Learn or Play.
   */
  getHighlightedNote(nowMs) {
    if (this.phase === "learn") {
      if (this.learnCompleteAtMs !== null) return null;
      return this.steps[this.learnIndex]?.note ?? null;
    }
    if (this.phase === "play") {
      for (const ev of this.playEvents) {
        if (ev.status === "pending" && ev.beatTimeMs >= nowMs - LEARN_CONFIG.goodWindowMs) {
          return ev.note;
        }
      }
    }
    return null;
  }

  /**
   * Compute active traveling light orbs approaching their target strings during Play.
   */
  getTravelingLights(nowMs) {
    if (this.phase !== "play") return [];
    const travelLeadMs = this.beatMs;
    const lights = [];

    for (const ev of this.playEvents) {
      if (ev.status !== "pending") continue;
      const msUntil = ev.beatTimeMs - nowMs;
      if (msUntil > travelLeadMs || msUntil < -LEARN_CONFIG.goodWindowMs * 0.4) continue;

      const progress = Math.min(1.12, Math.max(0, 1 - msUntil / travelLeadMs));
      lights.push({
        note: ev.note,
        hand: ev.hand,
        progress,
        msUntil,
        isNext: lights.length === 0,
      });
    }

    return lights;
  }

  /**
   * Return concise, large-text instruction content for the active Learn mode banner.
   */
  getPromptState(nowMs) {
    if (this.phase === "setup") {
      const target = this.getCurrentSetupTarget();
      if (!target) return null;
      return {
        phase: "setup",
        stepLabel: `Setup ${this.placedCount + 1} / ${this.targets.length}`,
        headline: `Pinch & pull ${target.note}`,
        subline: `${target.handLabel} side`,
        targetNote: target.note,
        feedback: this._getFeedback(nowMs),
      };
    }

    if (this.phase === "learn") {
      const step = this.steps[Math.min(this.learnIndex, this.steps.length - 1)];
      if (!step) return null;
      return {
        phase: "learn",
        stepLabel: `Learn ${Math.min(this.learnIndex + 1, this.steps.length)} / ${this.steps.length}`,
        headline: step.handLabel,
        subline: `Pluck ${step.note}`,
        targetNote: step.note,
        feedback: this._getFeedback(nowMs),
      };
    }

    if (this.phase === "play") {
      const next = this.playEvents.find((ev) => ev.status === "pending") ?? this.playEvents[this.playEvents.length - 1];
      if (!next) return null;
      return {
        phase: "play",
        stepLabel: `Play ${next.index + 1} / ${this.playEvents.length}`,
        headline: next.handLabel,
        subline: next.note,
        targetNote: next.note,
        feedback: this._getFeedback(nowMs),
      };
    }

    return null;
  }

  getScoreSummary() {
    const total = this.playEvents.length || this.steps.length;
    const hits = this.perfectCount + this.goodCount;
    const accuracy = total > 0 ? Math.round((hits / total) * 100) : 0;
    const maxPoints = total * 100;

    let message = "Keep practicing!";
    if (accuracy >= 90) message = "Beautiful playing!";
    else if (accuracy >= 70) message = "Great rhythm!";
    else if (accuracy >= 45) message = "Nice start!";

    return {
      songTitle: this.song.title,
      total,
      hits,
      perfect: this.perfectCount,
      good: this.goodCount,
      missed: this.missCount,
      skipped: this.skippedCount,
      score: this.score,
      maxPoints,
      accuracy,
      message,
    };
  }
}

/**
 * Web Audio Karplus-Strong harp synthesizer with light stereo convolution reverb.
 * - Zero external audio assets; runs cleanly on GitHub Pages.
 * - Unlocks AudioContext synchronously on the Start click.
 * - Synthesizes bright, bell-like plucked harp tones scaled by swipe velocity.
 */

export const NOTE_MIDI = Object.freeze({
  "C#5": 73,
  "D#5": 75,
  E5: 76,
  "F#5": 78,
  "G#5": 80,
  A5: 81,
  B5: 83,
  "C#6": 85,
  "D#6": 87,
  E6: 88,
});

export function noteToFrequency(note) {
  const midi = NOTE_MIDI[note];
  if (typeof midi !== "number") return 659.25; // Fallback E5
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Pure JS Karplus-Strong plucked string synthesizer with fractional delay tuning,
 * velocity-mapped brightness, pluck-position comb coloring, and subtle bell overtones.
 *
 * Exported directly so tuning and amplitude behavior can be verified in Node.
 *
 * @param {object} params
 * @param {number} params.frequency Fundamental frequency in Hz.
 * @param {number} params.sampleRate Audio sample rate in Hz.
 * @param {number} [params.durationSec=2.6] Rendered buffer length in seconds.
 * @param {number} [params.velocity=0.7] Normalized swipe velocity in [0.15, 1].
 * @param {number} [params.pluckPos=0.35] Normalized position along string in [0.1, 0.9].
 * @returns {Float32Array}
 */
export function synthesizeKarplusStrong({
  frequency,
  sampleRate,
  durationSec = 2.6,
  velocity = 0.7,
  pluckPos = 0.35,
}) {
  const v = Math.min(1, Math.max(0.15, velocity));
  const u = Math.min(0.9, Math.max(0.1, pluckPos));
  const totalSamples = Math.max(1, Math.floor(sampleRate * durationSec));
  const output = new Float32Array(totalSamples);

  // Brighter filter blend on harder/faster swipes (smaller blend = brighter high end).
  const filterBlend = 0.44 - v * 0.16; // 0.42 (soft) -> 0.28 (bright fast swipe)

  // Compensate fractional delay length for the phase delay of the 1-pole loop filter.
  const exactPeriod = sampleRate / frequency;
  const delaySamples = Math.max(2, exactPeriod - filterBlend);
  const bufLen = Math.ceil(delaySamples) + 4;
  const ring = new Float32Array(bufLen);
  const excitationLen = Math.max(2, Math.floor(delaySamples));

  // Build comb-shaped noise burst so plucking near center sounds rounder, near ends brighter.
  const noise = new Float32Array(excitationLen);
  let lastNoise = 0;
  for (let i = 0; i < excitationLen; i += 1) {
    // Deterministic-free white noise tilted slightly bright
    const raw = Math.random() * 2 - 1;
    // Gentle 1-pole smoothing removes harsh ultrasonic grit while preserving sparkle
    const soft = raw * 0.78 + lastNoise * 0.22;
    lastNoise = raw;
    noise[i] = soft;
  }

  // Subtract delayed copy for pluck-position harmonic shaping while keeping a rich fundamental
  const combOffset = Math.max(1, Math.floor(excitationLen * Math.min(u, 1 - u)));
  let maxExcite = 0.0001;
  for (let i = 0; i < excitationLen; i += 1) {
    const delayed = i >= combOffset ? noise[i - combOffset] * 0.36 : 0;
    const sample = noise[i] - delayed;
    ring[i] = sample;
    const abs = Math.abs(sample);
    if (abs > maxExcite) maxExcite = abs;
  }

  // Normalize initial excitation and remove DC offset
  let dc = 0;
  for (let i = 0; i < excitationLen; i += 1) {
    dc += ring[i];
  }
  dc /= excitationLen;
  for (let i = 0; i < excitationLen; i += 1) {
    ring[i] = (ring[i] - dc) / maxExcite;
  }

  // Pitch-normalized feedback decay so high notes ring warmly instead of dying out early.
  const pitchNorm = Math.min(1, Math.max(0, (frequency - 520) / 820));
  const ampAtOneSec = 0.34 - pitchNorm * 0.12 + v * 0.06; // ~0.26..0.40 after 1s
  const loopDecay = Math.pow(ampAtOneSec, 1 / frequency);

  let writeIdx = excitationLen % bufLen;
  let prevDelayed = 0;
  const bodyGain = 0.68 * (0.28 + 0.72 * v);
  const bellAmount = (0.09 + 0.09 * v) * bodyGain;

  // Fast complex-phasor recurrence for bell overtones (2x and 3x fundamental)
  const w2 = (2 * Math.PI * frequency * 2) / sampleRate;
  const cosW2 = Math.cos(w2);
  const sinW2 = Math.sin(w2);
  let s2 = 0;
  let c2 = 1;
  const w3 = (2 * Math.PI * frequency * 3) / sampleRate;
  const cosW3 = Math.cos(w3);
  const sinW3 = Math.sin(w3);
  let s3 = 0;
  let c3 = 1;

  // Multiplicative per-sample decay avoids Math.exp inside the hot loop
  let env2 = 0.65 * bellAmount;
  const dec2 = Math.exp(-7.5 / sampleRate);
  let env3 = 0.35 * bellAmount;
  const dec3 = Math.exp(-12.0 / sampleRate);

  const attackSamples = Math.max(1, Math.floor(sampleRate * 0.0022));
  const fadeOutSamples = Math.max(1, Math.floor(sampleRate * 0.09));
  const fadeStart = Math.max(0, totalSamples - fadeOutSamples);

  for (let n = 0; n < totalSamples; n += 1) {
    // Fractional delay read with linear interpolation for accurate tuning
    let readPos = writeIdx - delaySamples;
    if (readPos < 0) readPos += bufLen;
    const idx0 = readPos | 0;
    const idx1 = idx0 + 1 < bufLen ? idx0 + 1 : 0;
    const frac = readPos - idx0;
    const delayed = ring[idx0] + frac * (ring[idx1] - ring[idx0]);

    // Weighted 2-point loop lowpass filter
    const filtered = loopDecay * ((1 - filterBlend) * delayed + filterBlend * prevDelayed);
    prevDelayed = delayed;

    ring[writeIdx] = filtered;
    writeIdx += 1;
    if (writeIdx >= bufLen) writeIdx = 0;

    // Subtle bell-like harmonic sparkle on the initial attack
    const shimmer = s2 * env2 + s3 * env3;
    const nextS2 = s2 * cosW2 + c2 * sinW2;
    c2 = c2 * cosW2 - s2 * sinW2;
    s2 = nextS2;
    env2 *= dec2;

    const nextS3 = s3 * cosW3 + c3 * sinW3;
    c3 = c3 * cosW3 - s3 * sinW3;
    s3 = nextS3;
    env3 *= dec3;

    let env = 1;
    if (n < attackSamples) {
      env = n / attackSamples;
    } else if (n > fadeStart) {
      env = (totalSamples - n) / fadeOutSamples;
    }

    output[n] = (filtered * bodyGain + shimmer) * env;
  }

  return output;
}

function buildReverbImpulse(ctx, durationSec = 1.85, decayPower = 2.8) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const preFade = Math.floor(ctx.sampleRate * 0.01);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i += 1) {
      const progress = i / length;
      const env = Math.pow(1 - progress, decayPower) * (i < preFade ? i / preFade : 1);
      // Gentle darkening over the tail keeps the reverb warm and airy
      const white = Math.random() * 2 - 1;
      const damp = 0.22 + 0.45 * progress;
      lp = lp + (1 - damp) * (white - lp);
      data[i] = lp * env * 0.72;
    }
  }
  return impulse;
}

export class HarpAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.compressor = null;
    this.unlocked = false;
  }

  /**
   * Call synchronously inside the Start button click handler so Safari/Chrome
   * unlock Web Audio immediately on the user gesture.
   */
  unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.88;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.82;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.26;

      this.convolver = this.ctx.createConvolver();
      this.convolver.buffer = buildReverbImpulse(this.ctx, 1.85, 2.8);

      this.dryGain.connect(this.compressor);
      this.wetGain.connect(this.convolver);
      this.convolver.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    // Play a 1-sample silent buffer to satisfy strict mobile Safari unlocking.
    if (!this.unlocked) {
      try {
        const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.ctx.destination);
        src.start(0);
        this.unlocked = true;
      } catch {
        // Ignore if blocked; will retry on next gesture.
      }
    }

    return true;
  }

  /**
   * Play a plucked Karplus-Strong harp tone with light stereo reverb.
   *
   * @param {string} note E-major note name (e.g. "D#6").
   * @param {object} [options]
   * @param {number} [options.velocity=0.7] Normalized swipe speed [0.18..1].
   * @param {number} [options.pluckPos=0.35] Normalized string hit position [0.1..0.9].
   */
  playNote(note, { velocity = 0.7, pluckPos = 0.35 } = {}) {
    if (!this.ctx || this.ctx.state === "closed") return;
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }

    const frequency = noteToFrequency(note);
    const v = Math.min(1, Math.max(0.18, velocity));
    const samples = synthesizeKarplusStrong({
      frequency,
      sampleRate: this.ctx.sampleRate,
      durationSec: 2.4,
      velocity: v,
      pluckPos,
    });

    const buffer = this.ctx.createBuffer(1, samples.length, this.ctx.sampleRate);
    buffer.copyToChannel(samples, 0);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    // Velocity-scaled subtle high-shelf boost gives fast swipes extra sparkle.
    const gainNode = this.ctx.createGain();
    gainNode.gain.value = 0.32 + v * 0.68;

    source.connect(gainNode);
    gainNode.connect(this.dryGain);
    gainNode.connect(this.wetGain);

    source.start();
    source.onended = () => {
      source.disconnect();
      gainNode.disconnect();
    };
  }

  suspend() {
    if (this.ctx && this.ctx.state === "running") {
      this.ctx.suspend().catch(() => {});
    }
  }

  close() {
    if (this.ctx && this.ctx.state !== "closed") {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.unlocked = false;
  }
}

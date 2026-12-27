"use client";

import { resampleTo16k, TARGET_RATE } from "./wav";

/**
 * Median speaking pitch (F0) estimator using time-domain autocorrelation.
 * Used by the voice-match step: record ~8-10 s of the user's voice, then
 * find the preset voice whose measured pitch sits closest.
 */

const FRAME_MS = 40;
const MIN_F0_HZ = 70;
const MAX_F0_HZ = 350;

export function estimateF0(samples: Float32Array, srcRate: number): number | null {
  const pcm = resampleTo16k(samples, srcRate);
  if (pcm.length < TARGET_RATE) return null; // need at least 1 s

  const frameLen = Math.floor((FRAME_MS / 1000) * TARGET_RATE);
  const minLag = Math.floor(TARGET_RATE / MAX_F0_HZ);
  const maxLag = Math.floor(TARGET_RATE / MIN_F0_HZ);
  const step = Math.floor(frameLen / 2);

  const pitches: number[] = [];
  const energies: number[] = [];

  for (let start = 0; start + frameLen <= pcm.length; start += step) {
    const frame = pcm.subarray(start, start + frameLen);
    let energy = 0;
    for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
    energy = Math.sqrt(energy / frame.length);
    energies.push(energy);
    if (energy < 0.015) continue; // skip silence

    // Remove DC offset of the frame
    let mean = 0;
    for (let i = 0; i < frame.length; i++) mean += frame[i];
    mean /= frame.length;

    let bestLag = -1;
    let bestCorr = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let corr = 0;
      for (let i = 0; i + lag < frame.length; i++) {
        corr += (frame[i] - mean) * (frame[i + lag] - mean);
      }
      corr /= frame.length - lag;
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }
    if (bestLag > 0 && bestCorr > 0.0015) {
      pitches.push(TARGET_RATE / bestLag);
    }
  }

  if (energies.filter((e) => e >= 0.015).length < 6) return null; // mostly silence
  if (pitches.length < 5) return null;
  pitches.sort((a, b) => a - b);
  return pitches[Math.floor(pitches.length / 2)];
}

export function describePitch(f0: number): string {
  if (f0 < 105) return `Deep range (${Math.round(f0)} Hz)`;
  if (f0 < 145) return `Low range (${Math.round(f0)} Hz)`;
  if (f0 < 175) return `Mid range (${Math.round(f0)} Hz)`;
  if (f0 < 220) return `High range (${Math.round(f0)} Hz)`;
  return `Very high range (${Math.round(f0)} Hz)`;
}

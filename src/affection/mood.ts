import {
  AFFECTION_LIMITS,
  EMO_BASELINE,
  EMO_HALFLIFE_SEC,
  EMOTIONS,
  type EmotionName,
  MOOD_LEVELS,
  type MoodLevel,
  VALENCE_WEIGHTS,
} from '../config/constants.js';

export interface MoodCause {
  emotion: EmotionName;
  delta: number;
  reason: string;
  userId: string;
  at: number; // unix ms
}

export interface MoodState {
  emotions: Record<EmotionName, number>;
  lastTickAt: number;
  lastActivityAt: number;
  sleeping: boolean;
  wokeAt: number;
  causes: MoodCause[];
}

export function createInitialMoodState(now = Date.now()): MoodState {
  return {
    emotions: { ...EMO_BASELINE },
    lastTickAt: now,
    lastActivityAt: now,
    sleeping: false,
    wokeAt: 0,
    causes: [],
  };
}

export function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

export function decayMoodState(state: MoodState, now = Date.now()): MoodState {
  const dtSec = Math.max(0, (now - state.lastTickAt) / 1000);
  if (dtSec > 0) {
    for (const emo of EMOTIONS) {
      const base = EMO_BASELINE[emo];
      const halflife = EMO_HALFLIFE_SEC[emo];
      const factor = Math.pow(0.5, dtSec / halflife);
      state.emotions[emo] = clamp01(base + (state.emotions[emo] - base) * factor);
    }
    state.lastTickAt = now;
  }

  const idleSec = (now - state.lastActivityAt) / 1000;
  if (!state.sleeping && idleSec >= AFFECTION_LIMITS.sleepAfterSec) {
    state.sleeping = true;
    state.emotions.fatigue = clamp01(state.emotions.fatigue * 0.5);
  }

  const maxAgeMs = AFFECTION_LIMITS.causeMaxAgeSec * 1000;
  state.causes = state.causes.filter((c) => now - c.at <= maxAgeMs);

  return state;
}

export function computeValence(state: MoodState): number {
  let sum = 0;
  for (const emo of EMOTIONS) {
    const diff = state.emotions[emo] - EMO_BASELINE[emo];
    sum += diff * VALENCE_WEIGHTS[emo];
  }
  // Map roughly -1.5..+1.5 -> -100..+100
  return Math.max(-100, Math.min(100, Math.round(sum * 100)));
}

export function getMoodLevel(valence: number): MoodLevel {
  for (const lvl of MOOD_LEVELS) {
    if (valence >= lvl.min && valence < lvl.max) return lvl;
  }
  return MOOD_LEVELS[2]!;
}

export function getDominantEmotions(
  state: MoodState,
  limit = 2,
): Array<{ emotion: EmotionName; salience: number }> {
  return EMOTIONS.map((emo) => ({
    emotion: emo,
    salience: state.emotions[emo] - EMO_BASELINE[emo],
  }))
    .filter((item) => item.salience >= 0.08)
    .sort((a, b) => b.salience - a.salience)
    .slice(0, limit);
}

export function applyMoodDelta(
  state: MoodState,
  emotion: EmotionName,
  delta: number,
  reason: string,
  userId: string,
  now = Date.now(),
): number {
  const prev = state.emotions[emotion];
  const next = clamp01(prev + delta);
  const actual = next - prev;
  state.emotions[emotion] = next;

  if (Math.abs(actual) >= 0.03 && reason) {
    state.causes.push({
      emotion,
      delta: actual,
      reason: reason.slice(0, 60),
      userId,
      at: now,
    });
    if (state.causes.length > 30) {
      state.causes = state.causes.slice(-30);
    }
  }
  return actual;
}

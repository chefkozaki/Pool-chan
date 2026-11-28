import {
  AFFECTION_LIMITS,
  EMOTIONS,
  type EmotionName,
} from '../config/constants.js';
import { env } from '../config/env.js';
import { getDb } from '../memory/db.js';
import {
  applyBondTagDelta,
  getBondRank,
  getBondRecord,
  recordPassiveBondInteraction,
} from './bond.js';
import {
  applyMoodDelta,
  computeValence,
  createInitialMoodState,
  decayMoodState,
  getDominantEmotions,
  getMoodLevel,
  type MoodState,
} from './mood.js';

const MOOD_TAG_RE = /<mood>([\s\S]*?)<\/mood>/gi;
const BOND_TAG_RE = /<bond>\s*([+-]?\d+(?:\.\d+)?)\s*<\/bond>/gi;
const EMOTION_SET = new Set<string>(EMOTIONS);

export interface AffectionSnapshot {
  valence: number;
  moodLabel: string;
  moodDescription: string;
  dominant: Array<{ emotion: EmotionName; salience: number }>;
  bond: number;
  rankName: string;
  rankViName: string;
  recentlyWoke: boolean;
  recentCauses: Array<{ emotion: EmotionName; reason: string; delta: number }>;
}

export class AffectionManager {
  private state: MoodState = createInitialMoodState();
  private timer: NodeJS.Timeout | null = null;

  load(): void {
    const db = getDb();
    const row = db
      .prepare('SELECT state_json FROM affection_mood WHERE id = 1')
      .get() as { state_json: string } | undefined;

    if (row) {
      try {
        const parsed = JSON.parse(row.state_json) as MoodState;
        this.state = {
          ...createInitialMoodState(),
          ...parsed,
          emotions: {
            ...createInitialMoodState().emotions,
            ...(parsed.emotions ?? {}),
          },
          causes: Array.isArray(parsed.causes) ? parsed.causes : [],
        };
      } catch {
        this.state = createInitialMoodState();
      }
    } else {
      this.state = createInitialMoodState();
      this.flush();
    }
    decayMoodState(this.state);
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      decayMoodState(this.state);
      this.flush();
    }, AFFECTION_LIMITS.tickIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.flush();
  }

  flush(): void {
    try {
      const db = getDb();
      db.prepare(`
        INSERT INTO affection_mood (id, state_json, updated_at)
        VALUES (1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          state_json = excluded.state_json,
          updated_at = excluded.updated_at
      `).run(JSON.stringify(this.state), Date.now());
    } catch {
      // Ignore flush error if DB already closed during shutdown
    }
  }

  onInteraction(userId: string, now = Date.now()): AffectionSnapshot {
    decayMoodState(this.state, now);

    let recentlyWoke = false;
    if (this.state.sleeping) {
      this.state.sleeping = false;
      this.state.wokeAt = now;
      recentlyWoke = true;
    } else if (
      this.state.wokeAt > 0 &&
      (now - this.state.wokeAt) / 1000 <= AFFECTION_LIMITS.wakeWindowSec
    ) {
      recentlyWoke = true;
    }

    this.state.lastActivityAt = now;
    const bondRec = recordPassiveBondInteraction(userId, now);
    this.flush();

    return this.getSnapshot(userId, bondRec.bond, recentlyWoke);
  }

  getSnapshot(userId: string, overrideBond?: number, recentlyWoke = false): AffectionSnapshot {
    decayMoodState(this.state);
    const bond = overrideBond ?? getBondRecord(userId).bond;
    const rank = getBondRank(bond);
    const valence = computeValence(this.state);
    const level = getMoodLevel(valence);
    const dominant = getDominantEmotions(this.state);
    const recentCauses = this.state.causes
      .slice(-AFFECTION_LIMITS.maxRecentCauses)
      .reverse()
      .map((c) => ({ emotion: c.emotion, reason: c.reason, delta: c.delta }));

    return {
      valence,
      moodLabel: level.label,
      moodDescription: level.description,
      dominant,
      bond,
      rankName: rank.name,
      rankViName: rank.viName,
      recentlyWoke,
      recentCauses,
    };
  }

  buildPromptBlock(snapshot: AffectionSnapshot): string {
    const domStr =
      snapshot.dominant.length > 0
        ? snapshot.dominant
            .map((d) => `${d.emotion}(+${d.salience.toFixed(2)})`)
            .join(', ')
        : 'none';
    const causeStr =
      snapshot.recentCauses.length > 0
        ? snapshot.recentCauses
            .map((c) => `${c.emotion}: ${c.reason}`)
            .join('; ')
        : 'none';

    return [
      '<affection>',
      `Mood: ${snapshot.moodLabel} (valence ${snapshot.valence}/100) — ${snapshot.moodDescription}`,
      `Dominant emotions: ${domStr}`,
      `Bond with current user: ${snapshot.bond.toFixed(1)}/100 (${snapshot.rankViName} / ${snapshot.rankName})`,
      snapshot.recentlyWoke ? 'Note: Pool-chan vừa mới tỉnh giấc sau lúc nghỉ ngơi, hơi ngái ngủ nhẹ.' : '',
      `Recent emotional reasons: ${causeStr}`,
      '</affection>',
    ]
      .filter(Boolean)
      .join('\n');
  }

  parseAndApplyTags(replyText: string, userId: string, now = Date.now()): string {
    let cleaned = replyText;

    for (const match of replyText.matchAll(MOOD_TAG_RE)) {
      const inner = (match[1] ?? '').trim();
      const [deltasPart, reasonPart] = inner.split('|').map((s) => s.trim());
      const reason = reasonPart ?? '';

      if (deltasPart) {
        let count = 0;
        for (const token of deltasPart.split(/\s+/)) {
          if (count >= 3) break;
          const m = token.match(/^([a-z]+)([+-]\d+)$/i);
          if (!m) continue;
          const emo = m[1]!.toLowerCase();
          if (!EMOTION_SET.has(emo)) continue;
          const units = Math.max(-15, Math.min(15, Number(m[2])));
          applyMoodDelta(this.state, emo as EmotionName, units * 0.01, reason, userId, now);
          count += 1;
        }
      }
    }

    for (const match of replyText.matchAll(BOND_TAG_RE)) {
      const val = Number(match[1]);
      if (Number.isFinite(val)) {
        applyBondTagDelta(userId, val, env.timezone, now);
      }
    }

    cleaned = cleaned.replace(MOOD_TAG_RE, '').replace(BOND_TAG_RE, '').trim();
    this.flush();
    return cleaned;
  }
}

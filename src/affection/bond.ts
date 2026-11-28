import { AFFECTION_LIMITS, BOND_RANKS, type BondRank } from '../config/constants.js';
import { getDb } from '../memory/db.js';

export interface BondRecord {
  userId: string;
  bond: number;
  dailyTagGain: number;
  dailyTagDate: string | null;
  lastNegTagAt: number;
  lastInteractionAt: number;
}

export function getBondRank(bond: number): BondRank {
  const clamped = Math.max(0, Math.min(100, bond));
  for (const rank of BOND_RANKS) {
    if (clamped >= rank.min && clamped < rank.max) {
      return rank;
    }
  }
  return BOND_RANKS[0]!;
}

export function getDateKeyInTimezone(tz: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function getBondRecord(userId: string): BondRecord {
  const db = getDb();
  const row = db
    .prepare(
      'SELECT user_id, bond, daily_tag_gain, daily_tag_date, last_neg_tag_at, last_interaction_at FROM affection_bond WHERE user_id = ?',
    )
    .get(userId) as
    | {
        user_id: string;
        bond: number;
        daily_tag_gain: number;
        daily_tag_date: string | null;
        last_neg_tag_at: number;
        last_interaction_at: number;
      }
    | undefined;

  if (!row) {
    return {
      userId,
      bond: 0,
      dailyTagGain: 0,
      dailyTagDate: null,
      lastNegTagAt: 0,
      lastInteractionAt: Date.now(),
    };
  }

  return {
    userId: row.user_id,
    bond: row.bond,
    dailyTagGain: row.daily_tag_gain,
    dailyTagDate: row.daily_tag_date,
    lastNegTagAt: row.last_neg_tag_at,
    lastInteractionAt: row.last_interaction_at,
  };
}

export function saveBondRecord(record: BondRecord): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO affection_bond (user_id, bond, daily_tag_gain, daily_tag_date, last_neg_tag_at, last_interaction_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      bond = excluded.bond,
      daily_tag_gain = excluded.daily_tag_gain,
      daily_tag_date = excluded.daily_tag_date,
      last_neg_tag_at = excluded.last_neg_tag_at,
      last_interaction_at = excluded.last_interaction_at
  `).run(
    record.userId,
    record.bond,
    record.dailyTagGain,
    record.dailyTagDate,
    record.lastNegTagAt,
    record.lastInteractionAt,
  );
}

export function recordPassiveBondInteraction(userId: string, now = Date.now()): BondRecord {
  const rec = getBondRecord(userId);
  const rank = getBondRank(rec.bond);
  const gain = 0.6 * rank.expMultiplier;
  rec.bond = Math.min(100, Math.round((rec.bond + gain) * 100) / 100);
  rec.lastInteractionAt = now;
  saveBondRecord(rec);
  return rec;
}

export function applyBondTagDelta(
  userId: string,
  rawDelta: number,
  timezone: string,
  now = Date.now(),
): { applied: number; bond: number } {
  const clampedDelta = Math.max(
    AFFECTION_LIMITS.bondTagMin,
    Math.min(AFFECTION_LIMITS.bondTagMax, rawDelta),
  );
  if (clampedDelta === 0) {
    const cur = getBondRecord(userId);
    return { applied: 0, bond: cur.bond };
  }

  const rec = getBondRecord(userId);
  const dateKey = getDateKeyInTimezone(timezone, new Date(now));
  if (rec.dailyTagDate !== dateKey) {
    rec.dailyTagDate = dateKey;
    rec.dailyTagGain = 0;
  }

  let applied = 0;
  if (clampedDelta > 0) {
    const remainingCap = Math.max(0, AFFECTION_LIMITS.bondDailyPositiveCap - rec.dailyTagGain);
    const rank = getBondRank(rec.bond);
    const scaled = clampedDelta * Math.max(0.2, rank.expMultiplier);
    applied = Math.min(remainingCap, scaled);
    rec.dailyTagGain += applied;
  } else {
    const sinceLastNegSec = (now - rec.lastNegTagAt) / 1000;
    if (sinceLastNegSec >= AFFECTION_LIMITS.bondNegativeCooldownSec) {
      applied = clampedDelta;
      rec.lastNegTagAt = now;
    }
  }

  rec.bond = Math.max(0, Math.min(100, Math.round((rec.bond + applied) * 100) / 100));
  rec.lastInteractionAt = now;
  saveBondRecord(rec);
  return { applied, bond: rec.bond };
}

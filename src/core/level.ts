import type { GameId } from '../games/types';
import { MAX_LEVEL, MIN_LEVEL } from './staircase';
import { clamp } from './timing';

/** Core games count more toward the index. Games not yet played are left out. */
export const GAME_WEIGHTS: Record<GameId, number> = {
  targetTap: 1.5,
  stickDrop: 1.5,
  goNoGo: 1,
  numberHunt: 1,
  movingGap: 1,
  sideFlash: 1,
  track3: 1,
};

export type Levels = Partial<Record<GameId, number>>;

/** Reaction Index 0..100 from per-game levels (1..10). */
export function reactionIndex(levels: Levels): number {
  let sum = 0;
  let w = 0;
  for (const id of Object.keys(levels) as GameId[]) {
    const lv = levels[id];
    if (lv == null) continue;
    sum += ((clamp(lv, MIN_LEVEL, MAX_LEVEL) - MIN_LEVEL) / (MAX_LEVEL - MIN_LEVEL)) * GAME_WEIGHTS[id];
    w += GAME_WEIGHTS[id];
  }
  return w ? Math.round((sum / w) * 100) : 0;
}

/** Tier 1..5. Bands are fixed criteria set by the app, not population percentiles. */
export const TIER_FLOORS = [0, 20, 40, 60, 80] as const;
export type Tier = 1 | 2 | 3 | 4 | 5;

export function tierOf(index: number): Tier {
  let tier = 1;
  TIER_FLOORS.forEach((floor, i) => {
    if (index >= floor) tier = i + 1;
  });
  return tier as Tier;
}

/** Points still needed for the next tier, or null at the top tier. */
export function pointsToNextTier(index: number): number | null {
  const tier = tierOf(index);
  return tier === 5 ? null : TIER_FLOORS[tier] - index;
}

/** i18n key of a tier name, e.g. tier.3 */
export const tierKey = (tier: Tier) => `tier.${tier}`;

export const TEST_INTERVAL_DAYS = 14;

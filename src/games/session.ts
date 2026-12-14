import { state } from '../core/storage';
import { MAX_LEVEL } from '../core/staircase';
import type { Rng } from '../core/timing';
import { CORE_GAMES, EXTRA_GAMES, GAMES } from './index';
import type { GameDef } from './types';

/**
 * Extra games join sessions and the level test after this many full training sessions.
 * 0 = every game is open from the start (only the first placement test stays core-only, to keep it short).
 */
export const UNLOCK_AFTER_SESSIONS = 0;
const ROUNDS_PER_SESSION = 3;

export const fullTrainingSessions = (): number =>
  state.history.filter((s) => s.kind === 'train' && s.results.length >= ROUNDS_PER_SESSION).length;

export const extrasUnlocked = (): boolean => fullTrainingSessions() >= UNLOCK_AFTER_SESSIONS;

/** Games in the level test: the core three for the first (placement) test, then every unlocked game. */
export const testGames = (first: boolean): readonly GameDef[] => (!first && extrasUnlocked() ? GAMES : CORE_GAMES);

/** Weaker and never-played games are more likely to be picked. */
function weight(def: GameDef): number {
  const lv = state.levels[def.id] ?? state.trainLevels[def.id];
  return lv == null ? MAX_LEVEL : MAX_LEVEL + 1 - lv;
}

function pickWeighted(pool: GameDef[], rng: Rng): GameDef {
  const total = pool.reduce((a, d) => a + weight(d), 0);
  let r = rng() * total;
  for (const d of pool) {
    r -= weight(d);
    if (r <= 0) return d;
  }
  return pool[pool.length - 1];
}

/**
 * The three games of a training session. Before the extras unlock: the core three.
 * After: one core game plus two more from all games, each drawn with weak games favoured.
 */
export function sessionGames(rng: Rng = Math.random): GameDef[] {
  if (!extrasUnlocked()) return [...CORE_GAMES];
  const chosen = [pickWeighted([...CORE_GAMES], rng)];
  while (chosen.length < ROUNDS_PER_SESSION) {
    const pool = [...CORE_GAMES, ...EXTRA_GAMES].filter((d) => !chosen.includes(d));
    chosen.push(pickWeighted(pool, rng));
  }
  return chosen;
}

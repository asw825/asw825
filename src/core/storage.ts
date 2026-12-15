import type { GameId, GameResult } from '../games/types';
import type { Lang } from '../i18n';
import { reactionIndex, tierOf, type Levels, type Tier } from './level';

export type Hand = 'right' | 'left';
export type AgeBand = 'u20' | '20s' | '30s' | '40s' | '50s' | '60p';
export type SessionKind = 'test' | 'train';

/** Per-game summary kept in history (raw trials are not stored). */
export type StoredResult = Omit<GameResult, 'trials'>;

export interface SessionRecord {
  at: number; // epoch ms
  kind: SessionKind;
  results: StoredResult[];
  /** Reaction Index after this session; only set for tests. */
  index?: number;
  /** Official tier after this exam; only set for tests. */
  tier?: Tier;
  /** True for the first (placement) exam. */
  placement?: boolean;
}

export interface AppState {
  version: 1;
  lang: Lang | null;
  onboarded: boolean;
  safetyAccepted: boolean;
  hand: Hand;
  ageBand: AgeBand | null;
  sound: boolean;
  /** Strobe option for training rounds (off by default). */
  strobe: boolean;
  /** Median simple tap reaction on this device, from calibration. */
  baselineMs: number | null;
  /** Official levels: change only through the weekly exam. */
  levels: Levels;
  /** Official tier: changes only through the weekly exam (null until the placement exam). */
  tier: Tier | null;
  /** Exams in a row scored below the current tier (see core/exam). */
  strikes: number;
  /** When the latest weekly exam was started. Starting uses up that week's attempt, finished or not. */
  examStartedAt?: number;
  /** Where training difficulty starts next time; follows the staircase. */
  trainLevels: Levels;
  tutorialsSeen: GameId[];
  warmupsDone: number;
  history: SessionRecord[];
}

const KEY = 'reaction-trainer.v1';
const HISTORY_LIMIT = 200;

const defaults = (): AppState => ({
  version: 1,
  lang: null,
  onboarded: false,
  safetyAccepted: false,
  hand: 'right',
  ageBand: null,
  sound: true,
  strobe: false,
  baselineMs: null,
  levels: {},
  tier: null,
  strikes: 0,
  trainLevels: {},
  tutorialsSeen: [],
  warmupsDone: 0,
  history: [],
});

/** Data saved before tiers were stored: derive the tier from the levels already earned. */
function migrate(s: AppState): AppState {
  if (s.tier == null && Object.keys(s.levels).length > 0) s.tier = tierOf(reactionIndex(s.levels));
  return s;
}

function read(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate({ ...defaults(), ...(JSON.parse(raw) as Partial<AppState>) });
  } catch {
    // Storage can be unavailable (private mode, sandboxed frame): run in memory.
  }
  return defaults();
}

/** The single app state object. Mutate it, then call save(). */
export const state: AppState = read();

export function save(): void {
  if (state.history.length > HISTORY_LIMIT) state.history = state.history.slice(-HISTORY_LIMIT);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Keep running without persistence.
  }
}

export function resetAll(): void {
  Object.assign(state, defaults());
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

/** Everything the app has saved, as text the player can copy to another phone or browser. */
export const exportState = (): string => JSON.stringify(state);

/**
 * Replace all saved data with text produced by exportState().
 * Returns false (and changes nothing) if the text is not valid app data.
 */
export function importState(text: string): boolean {
  let data: Partial<AppState>;
  try {
    data = JSON.parse(text) as Partial<AppState>;
  } catch {
    return false;
  }
  if (!data || typeof data !== 'object' || data.version !== 1 || !Array.isArray(data.history) || typeof data.levels !== 'object')
    return false;
  Object.assign(state, migrate({ ...defaults(), ...data } as AppState));
  save();
  return true;
}

export const strip = (r: GameResult): StoredResult => {
  const { trials: _trials, ...rest } = r;
  return rest;
};

export const lastTest = (): SessionRecord | undefined =>
  [...state.history].reverse().find((s) => s.kind === 'test');

/** The test before the latest one, for showing change. */
export const previousTest = (): SessionRecord | undefined =>
  state.history.filter((s) => s.kind === 'test').slice(-2, -1)[0];

/** Best (lowest) median reaction time recorded for a game, across all sessions. */
export function bestRt(gameId: GameId): number | null {
  let best: number | null = null;
  for (const s of state.history)
    for (const r of s.results)
      if (r.gameId === gameId && r.medianRtMs != null && (best == null || r.medianRtMs < best)) best = r.medianRtMs;
  return best;
}

import type { GameId, GameResult } from '../games/types';
import type { Lang } from '../i18n';
import { TEST_INTERVAL_DAYS, type Levels } from './level';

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
  /** Official levels: change only through the level test. */
  levels: Levels;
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
  trainLevels: {},
  tutorialsSeen: [],
  warmupsDone: 0,
  history: [],
});

function read(): AppState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...defaults(), ...(JSON.parse(raw) as Partial<AppState>) };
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

export const strip = (r: GameResult): StoredResult => {
  const { trials: _trials, ...rest } = r;
  return rest;
};

export const lastTest = (): SessionRecord | undefined =>
  [...state.history].reverse().find((s) => s.kind === 'test');

/** The test before the latest one, for showing change. */
export const previousTest = (): SessionRecord | undefined =>
  state.history.filter((s) => s.kind === 'test').slice(-2, -1)[0];

export function testDue(nowMs = Date.now()): boolean {
  const t = lastTest();
  return !t || nowMs - t.at >= TEST_INTERVAL_DAYS * 86_400_000;
}

/** Best (lowest) median reaction time recorded for a game, across all sessions. */
export function bestRt(gameId: GameId): number | null {
  let best: number | null = null;
  for (const s of state.history)
    for (const r of s.results)
      if (r.gameId === gameId && r.medianRtMs != null && (best == null || r.medianRtMs < best)) best = r.medianRtMs;
  return best;
}

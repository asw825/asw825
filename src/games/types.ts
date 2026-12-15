import type { Rng } from '../core/timing';
import type { Fx } from '../ui/feedback';

/** Games of the base app: they make up the Reaction Index and the weekly exam. */
export type BaseGameId = 'targetTap' | 'stickDrop' | 'goNoGo' | 'numberHunt' | 'movingGap' | 'sideFlash' | 'track3';
/** Games of the sport packs: practice only, never part of the index, the exam or the tier. */
export type PackGameId = 'padWork' | 'boxDefense' | 'sprawl' | 'shotTiming';
export type GameId = BaseGameId | PackGameId;

/**
 * tutorial: slow, ends after `maxTrials`, result is discarded.
 * train:    starts at the player's last training level.
 * test:     fixed start level and duration, used for the official level.
 */
export type GameMode = 'tutorial' | 'train' | 'test';

export interface GameConfig {
  mode: GameMode;
  durationMs: number;
  /** Difficulty to start the staircase at, 1..10. */
  startLevel: number;
  /** If set, the game must report finished() once this many trials are recorded. */
  maxTrials?: number;
  /**
   * Strobe option (training only): the target periodically fades out and back.
   * Games that support it multiply the target's alpha by strobeAlpha(t) from core/strobe.
   */
  strobe?: boolean;
}

/** One stimulus and how the player answered it. */
export interface TrialRecord {
  /** Time from stimulus onset to the tap; null when there was no tap. */
  rtMs: number | null;
  correct: boolean;
  /** Difficulty level (1..10) this trial was presented at. */
  level: number;
}

export interface GameResult {
  gameId: GameId;
  trials: TrialRecord[];
  hits: number;
  misses: number;
  /** Taps that hit nothing, or taps on a stimulus that must not be tapped. */
  falseTaps: number;
  medianRtMs: number | null;
  /** 0..1 */
  accuracy: number;
  /** 1..10, where the staircase settled. */
  levelReached: number;
  efficiencyMs: number | null;
}

/** What the runner gives a game. Sizes are CSS pixels; (0,0) is the canvas top-left. */
export interface GameEnv {
  width: number;
  height: number;
  rng: Rng;
  fx: Fx;
}

/**
 * A running game. The runner owns the canvas, the clock and the input:
 * all times `t` are milliseconds since the round started (same clock for
 * update and pointerDown), so reaction time = tap t - onset t.
 * Record a stimulus' onset as the `t` of the update() call that first shows it.
 */
export interface GameInstance {
  pointerDown(x: number, y: number, t: number): void;
  /** Finger lifted (same clock and coordinates as pointerDown). Use with pointerDown to read a swipe. */
  pointerUp?(x: number, y: number, t: number): void;
  /** Advance the simulation. dt is ms since the previous update. */
  update(t: number, dt: number): void;
  /** Draw the current frame. The canvas is already cleared to the background. */
  render(ctx: CanvasRenderingContext2D): void;
  /** Short text for the top-left of the HUD, e.g. the hit count. */
  hudText?(): string;
  /** Return true to end before the time runs out (used with maxTrials). */
  finished?(): boolean;
  /** Called once when the round ends. Use buildResult() from core/scoring. */
  result(): GameResult;
}

export interface GameDef {
  id: GameId;
  /** i18n key of the game's name. */
  nameKey: string;
  /** i18n keys of the 2–3 short tutorial steps, in order. */
  tutorialKeys: string[];
  /** True if the game honours cfg.strobe. */
  supportsStrobe?: boolean;
  create(env: GameEnv, cfg: GameConfig): GameInstance;
}

import type { GameId, GameResult, TrialRecord } from '../games/types';
import { MAX_LEVEL, MIN_LEVEL } from './staircase';
import { clamp, mean, median } from './timing';

/**
 * Turns raw trials into a result. Every game ends by calling this.
 * levelReached is the mean difficulty over the second half of the run,
 * i.e. where the staircase settled.
 */
export function buildResult(gameId: GameId, trials: TrialRecord[], falseTaps = 0): GameResult {
  const correct = trials.filter((t) => t.correct);
  const rts = correct.map((t) => t.rtMs).filter((v): v is number => v != null);
  const medianRtMs = median(rts);
  const accuracy = trials.length ? correct.length / trials.length : 0;
  const tail = trials.slice(Math.floor(trials.length / 2)).map((t) => t.level);
  const levelReached = clamp(mean(tail) ?? MIN_LEVEL, MIN_LEVEL, MAX_LEVEL);
  return {
    gameId,
    trials,
    hits: correct.length,
    misses: trials.length - correct.length,
    falseTaps,
    medianRtMs,
    accuracy,
    levelReached,
    // Speed adjusted for accuracy: lower is better; null when nothing was hit.
    efficiencyMs: medianRtMs != null && accuracy > 0 ? medianRtMs / accuracy : null,
  };
}

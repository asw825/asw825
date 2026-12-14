import type { GameId, GameResult } from '../games/types';
import { stubScreen } from './_stub';

export interface TrainSummary {
  results: GameResult[];
  /** Best median reaction time per game before this session (null if none). */
  previousBest: Record<GameId, number | null>;
}

/** After a training session: per-game stats, change vs personal best, then a rest reminder. */
export async function results(root: HTMLElement, summary: TrainSummary): Promise<void> {
  await stubScreen(root, `results ${summary.results.length}`);
}

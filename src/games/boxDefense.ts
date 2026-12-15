import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import type { GameConfig, GameDef, GameEnv, GameInstance } from './types';

// STUB: to be replaced by the real game.
function create(_env: GameEnv, cfg: GameConfig): GameInstance {
  staircaseFor(cfg.mode, cfg.startLevel);
  return { pointerDown() {}, update() {}, render() {}, result: () => buildResult('boxDefense', []) };
}

export const boxDefense: GameDef = { id: 'boxDefense', nameKey: 'game.boxDefense.name', tutorialKeys: ['game.boxDefense.tut1', 'game.boxDefense.tut2', 'game.boxDefense.tut3'], create };

import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import type { GameConfig, GameDef, GameEnv, GameInstance } from './types';

// STUB: to be replaced by the real game.
function create(_env: GameEnv, cfg: GameConfig): GameInstance {
  staircaseFor(cfg.mode, cfg.startLevel);
  return { pointerDown() {}, update() {}, render() {}, result: () => buildResult('padWork', []) };
}

export const padWork: GameDef = { id: 'padWork', nameKey: 'game.padWork.name', tutorialKeys: ['game.padWork.tut1', 'game.padWork.tut2', 'game.padWork.tut3'], create };

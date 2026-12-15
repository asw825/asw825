import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import type { GameConfig, GameDef, GameEnv, GameInstance } from './types';

// STUB: to be replaced by the real game.
function create(_env: GameEnv, cfg: GameConfig): GameInstance {
  staircaseFor(cfg.mode, cfg.startLevel);
  return { pointerDown() {}, update() {}, render() {}, result: () => buildResult('shotTiming', []) };
}

export const shotTiming: GameDef = { id: 'shotTiming', nameKey: 'game.shotTiming.name', tutorialKeys: ['game.shotTiming.tut1', 'game.shotTiming.tut2', 'game.shotTiming.tut3'], create };

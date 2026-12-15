import { buildResult } from '../core/scoring';
import { staircaseFor } from '../core/staircase';
import type { GameConfig, GameDef, GameEnv, GameInstance } from './types';

// STUB: to be replaced by the real game.
function create(_env: GameEnv, cfg: GameConfig): GameInstance {
  staircaseFor(cfg.mode, cfg.startLevel);
  return { pointerDown() {}, update() {}, render() {}, result: () => buildResult('sprawl', []) };
}

export const sprawl: GameDef = { id: 'sprawl', nameKey: 'game.sprawl.name', tutorialKeys: ['game.sprawl.tut1', 'game.sprawl.tut2', 'game.sprawl.tut3'], create };

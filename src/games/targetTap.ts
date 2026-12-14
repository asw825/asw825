import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const targetTap: GameDef = {
  id: 'targetTap',
  nameKey: 'game.targetTap.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('targetTap', []),
  }),
};

import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const movingGap: GameDef = {
  id: 'movingGap',
  nameKey: 'game.movingGap.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('movingGap', []),
  }),
};

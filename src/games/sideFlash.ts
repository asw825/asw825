import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const sideFlash: GameDef = {
  id: 'sideFlash',
  nameKey: 'game.sideFlash.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('sideFlash', []),
  }),
};

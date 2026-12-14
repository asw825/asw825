import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const stickDrop: GameDef = {
  id: 'stickDrop',
  nameKey: 'game.stickDrop.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('stickDrop', []),
  }),
};

import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const goNoGo: GameDef = {
  id: 'goNoGo',
  nameKey: 'game.goNoGo.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('goNoGo', []),
  }),
};

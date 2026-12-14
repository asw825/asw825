import { buildResult } from '../core/scoring';
import type { GameDef } from './types';

// STUB: replaced by the real game.
export const numberHunt: GameDef = {
  id: 'numberHunt',
  nameKey: 'game.numberHunt.name',
  tutorialKeys: [],
  create: () => ({
    pointerDown() {},
    update() {},
    render() {},
    result: () => buildResult('numberHunt', []),
  }),
};

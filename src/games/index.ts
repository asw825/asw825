import { goNoGo } from './goNoGo';
import { stickDrop } from './stickDrop';
import { targetTap } from './targetTap';
import { movingGap } from './movingGap';
import { numberHunt } from './numberHunt';
import { sideFlash } from './sideFlash';
import { track3 } from './track3';
import { padWork } from './padWork';
import { boxDefense } from './boxDefense';
import { sprawl } from './sprawl';
import { shotTiming } from './shotTiming';
import type { GameDef, GameId } from './types';

/** Core games: always in the level test, and the only ones in the first sessions. */
export const CORE_GAMES: readonly GameDef[] = [targetTap, stickDrop, goNoGo];
/** Extra games: join sessions and the level test once unlocked; always available in practice. */
export const EXTRA_GAMES: readonly GameDef[] = [movingGap, sideFlash, track3, numberHunt];
/** Every game, in display order. */
export const GAMES: readonly GameDef[] = [...CORE_GAMES, ...EXTRA_GAMES];

export interface SportPack {
  id: 'boxing' | 'wrestling';
  nameKey: string;
  descKey: string;
  games: readonly GameDef[];
}
/** Sport packs: extra games played from the Packs screen. They never touch the index, the exam or the tier. */
export const PACKS: readonly SportPack[] = [
  { id: 'boxing', nameKey: 'pack.boxing.name', descKey: 'pack.boxing.desc', games: [padWork, boxDefense] },
  { id: 'wrestling', nameKey: 'pack.wrestling.name', descKey: 'pack.wrestling.desc', games: [sprawl, shotTiming] },
];
/** Sport packs are on hold: false hides the entry on the home screen. The direct test entry (start=packs) still works. */
export const PACKS_ENABLED = false;
export const PACK_GAMES: readonly GameDef[] = PACKS.flatMap((p) => p.games);
export const ALL_GAMES: readonly GameDef[] = [...GAMES, ...PACK_GAMES];

export const gameById = (id: GameId): GameDef => ALL_GAMES.find((g) => g.id === id)!;

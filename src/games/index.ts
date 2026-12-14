import { goNoGo } from './goNoGo';
import { stickDrop } from './stickDrop';
import { targetTap } from './targetTap';
import { movingGap } from './movingGap';
import { numberHunt } from './numberHunt';
import { sideFlash } from './sideFlash';
import { track3 } from './track3';
import type { GameDef, GameId } from './types';

/** Core games: always in the level test, and the only ones in the first sessions. */
export const CORE_GAMES: readonly GameDef[] = [targetTap, stickDrop, goNoGo];
/** Extra games: join sessions and the level test once unlocked; always available in practice. */
export const EXTRA_GAMES: readonly GameDef[] = [movingGap, sideFlash, track3, numberHunt];
/** Every game, in display order. */
export const GAMES: readonly GameDef[] = [...CORE_GAMES, ...EXTRA_GAMES];

export const gameById = (id: GameId): GameDef => GAMES.find((g) => g.id === id)!;

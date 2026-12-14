import { goNoGo } from './goNoGo';
import { stickDrop } from './stickDrop';
import { targetTap } from './targetTap';
import type { GameDef, GameId } from './types';

/** Phase 1 games, in the order a session plays them. */
export const GAMES: readonly GameDef[] = [targetTap, stickDrop, goNoGo];

export const gameById = (id: GameId): GameDef => GAMES.find((g) => g.id === id)!;
